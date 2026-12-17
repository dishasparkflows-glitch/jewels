const mongoose = require('mongoose');
const Invoice = require('./invoice.model');
const Setting = require('../setting/setting.model');
const Product = require('../product/product.model');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const { escapeRegex } = require('../../utils/string');
const { generateCustomInvoicePDF } = require('../../utils/invoiceGenerator');
const { getCompanyPrefix } = require('../../utils/brand');

const round2 = (num) => Math.round(((Number(num) || 0) + Number.EPSILON) * 100) / 100;
const roundWeight = (num) => Math.round(((Number(num) || 0) + Number.EPSILON) * 1000) / 1000;

const DEFAULT_INVOICE_TERMS = [
  '1. Certified Jewellery: All gold & diamond jewellery is hallmarked and accompanied by certified authenticity.',
  '2. Goods once sold will be taken back or exchanged within 7 days only in original unworn condition with tags and certificate.',
  '3. Making charges and applicable GST are non-refundable on custom or engraved orders.',
  '4. Payment is subject to realization of cheque / NEFT / RTGS / UPI settlement.',
  '5. Subject to local jurisdiction only.',
].join('\n');

function extractProductImageUrl(product) {
  if (!product) return '';
  if (product.image?.url) return product.image.url;
  if (Array.isArray(product.images)) {
    const img = product.images.find((entry) => entry?.url);
    if (img?.url) return img.url;
  }
  if (Array.isArray(product.ornate?.ornateImages)) {
    const img = product.ornate.ornateImages.find((entry) => entry?.url);
    if (img?.url) return img.url;
  }
  if (Array.isArray(product.colorImages)) {
    for (const ci of product.colorImages) {
      const img = Array.isArray(ci.images)
        ? ci.images.find((entry) => entry?.url && entry.mediaType !== 'video')
        : null;
      if (img?.url) return img.url;
    }
  }
  return '';
}

function buildGoldBreakupFromInputs(rawBreakup = {}, variant = null, product = null) {
  const metalWeight = roundWeight(
    rawBreakup.metalWeight ?? variant?.metalWeight ?? product?.specifications?.metalWeight ?? 0
  );
  const metalRate = round2(rawBreakup.metalRate ?? variant?.metalRate ?? 0);
  const metalCost = round2(
    rawBreakup.metalCost !== undefined
      ? rawBreakup.metalCost
      : (variant?.metalCost ?? (metalWeight * metalRate))
  );

  const centerDiamondWeight = roundWeight(
    rawBreakup.centerDiamondWeight ?? variant?.centerDiamondWeight ?? 0
  );
  const centerDiamondCost = round2(
    rawBreakup.centerDiamondCost ?? variant?.centerDiamondCost ?? 0
  );
  const centerDiamondRate = round2(
    rawBreakup.centerDiamondRate !== undefined
      ? rawBreakup.centerDiamondRate
      : (variant?.centerDiamondRate ??
        (centerDiamondWeight > 0 && centerDiamondCost > 0
          ? centerDiamondCost / centerDiamondWeight
          : 0))
  );

  const colorStoneWeight = roundWeight(
    rawBreakup.colorStoneWeight ?? variant?.colorStoneWeight ?? 0
  );
  const colorStoneRate = round2(rawBreakup.colorStoneRate ?? variant?.colorStoneRate ?? 0);
  const colorStoneCost = round2(
    rawBreakup.colorStoneCost ?? variant?.colorStoneCost ?? 0
  );

  const sideDiamondWeight = roundWeight(
    rawBreakup.sideDiamondWeight ?? variant?.sideDiamondWeight ?? 0
  );
  const sideDiamondCost = round2(
    rawBreakup.sideDiamondCost ?? variant?.sideDiamondCost ?? 0
  );
  const sideDiamondRate = round2(
    rawBreakup.sideDiamondRate !== undefined
      ? rawBreakup.sideDiamondRate
      : (sideDiamondWeight > 0 && sideDiamondCost > 0
          ? sideDiamondCost / sideDiamondWeight
          : 0)
  );

  const sideColorStoneWeight = roundWeight(
    rawBreakup.sideColorStoneWeight ?? variant?.sideColorStoneWeight ?? 0
  );
  const sideColorStoneRate = round2(
    rawBreakup.sideColorStoneRate ?? variant?.sideColorStoneRate ?? 0
  );
  const sideColorStoneCost = round2(
    rawBreakup.sideColorStoneCost ?? variant?.sideColorStoneCost ?? 0
  );

  const labourCharge = round2(
    rawBreakup.labourCharge ?? variant?.labourCharge ?? variant?.computedMakingCharge ?? 0
  );
  const certificateCharge = round2(
    rawBreakup.certificateCharge ?? product?.pricing?.certificateCharge ?? 0
  );
  const otherAmount = round2(rawBreakup.otherAmount ?? 0);

  const subtotal = round2(
    metalCost +
      centerDiamondCost +
      colorStoneCost +
      sideDiamondCost +
      sideColorStoneCost +
      labourCharge +
      certificateCharge +
      otherAmount
  );

  const gstPercentage = round2(
    rawBreakup.gstPercentage ?? product?.pricing?.gstPercentage ?? 3
  );
  const gstAmount = round2((subtotal * gstPercentage) / 100);
  const unitFinalPrice = round2(subtotal + gstAmount);

  return {
    metalWeight,
    metalRate,
    metalCost,
    centerDiamondWeight,
    centerDiamondRate,
    centerDiamondCost,
    colorStoneWeight,
    colorStoneRate,
    colorStoneCost,
    sideDiamondWeight,
    sideDiamondRate,
    sideDiamondCost,
    sideColorStoneWeight,
    sideColorStoneRate,
    sideColorStoneCost,
    labourCharge,
    certificateCharge,
    otherAmount,
    subtotal,
    gstPercentage,
    gstAmount,
    unitFinalPrice,
  };
}

class InvoiceService {
  async getSettingDoc() {
    return (await Setting.findOne({ 'meta.deletedAt': null }).lean()) || {};
  }

  // ------------------------------- get defaults for creating invoice ----------------------------
  async getDefaults() {
    const [setting, nextInvoiceNumber] = await Promise.all([
      this.getSettingDoc(),
      Invoice.peekNextInvoiceNumber(new Date()),
    ]);

    const b = setting?.businessDetails || {};

    return {
      nextInvoiceNumber,
      invoiceDate: new Date().toISOString(),
      seller: {
        companyName: b.companyName || '',
        gstNumber: b.gstCode || '',
        panNumber: b.panCode || '',
        email: b.emailAddress || '',
        phone: b.mobileNumber || '',
        address: b.storeAddress || '',
      },
      bankDetails: {
        accountHolderName: b.companyName || '',
        bankName: b.bankName || '',
        accountNumber: b.bankAccountNumber || '',
        ifscCode: b.ifscCode || '',
        branchName: '',
      },
      defaultTerms: DEFAULT_INVOICE_TERMS,
      logoUrl: setting?.logoImage?.url || setting?.mobileLogoImage?.url || '',
    };
  }

  // ------------------------------- normalize and calculate invoice totals ----------------------------
  async buildNormalizedInvoiceData(payload = {}) {
    const customerName = String(payload.customer?.name || '').trim();
    if (!customerName) {
      throw new ApiError(400, 'Customer name is required');
    }

    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    if (rawItems.length === 0) {
      throw new ApiError(400, 'Please add at least one product to the invoice');
    }

    const productIds = rawItems
      .map((item) => item.productId)
      .filter((id) => id && mongoose.isValidObjectId(id));

    const productMap = new Map();
    if (productIds.length > 0) {
      const products = await Product.find({
        _id: { $in: productIds },
        'meta.deletedAt': null,
      })
        .select('basicInfo pricing specifications ornate variants productType isOrnate image images colorImages')
        .lean();
      products.forEach((p) => productMap.set(String(p._id), p));
    }

    let goldTaxableSubtotal = 0;
    let silverMrpSubtotal = 0;
    let diamondSubtotal = 0;
    let gstTotal = 0;

    const normalizedItems = rawItems.map((rawItem, index) => {
      const product = rawItem.productId ? productMap.get(String(rawItem.productId)) : null;
      const isOrnate = Boolean(rawItem.isOrnate ?? product?.isOrnate);
      const rawType = String(rawItem.productType || product?.productType || 'gold').toLowerCase();
      const productType = isOrnate
        ? 'silver'
        : (['gold', 'silver', 'diamond'].includes(rawType) ? rawType : 'gold');

      const variant = product && rawItem.variantId && Array.isArray(product.variants)
        ? product.variants.find((v) => String(v._id) === String(rawItem.variantId))
        : null;

      const title = String(rawItem.title || product?.basicInfo?.title || '').trim();
      if (!title) {
        throw new ApiError(400, `Item #${index + 1} title is required`);
      }

      const quantity = Math.max(1, parseInt(rawItem.quantity, 10) || 1);
      const sku = String(rawItem.sku || variant?.sku || product?.basicInfo?.sku || '').trim();
      const hsnCode = String(rawItem.hsnCode || '7113').trim();
      const imageUrl = String(rawItem.imageUrl || extractProductImageUrl(product) || '').trim();
      const variantLabel = String(rawItem.variantLabel || variant?.combination || '').trim();
      const metalPurity = String(rawItem.metalPurity || '').trim();
      const metalColor = String(rawItem.metalColor || '').trim();
      const size = String(rawItem.size || '').trim();

      if (productType === 'silver') {
        // Silver products display ONLY MRP (no gold price breakup)
        const mrp = round2(
          rawItem.mrp !== undefined && rawItem.mrp !== ''
            ? rawItem.mrp
            : (product?.pricing?.mrp ?? product?.pricing?.salePrice ?? 0)
        );
        const lineTotal = round2(mrp * quantity);
        silverMrpSubtotal = round2(silverMrpSubtotal + lineTotal);

        return {
          productId: product ? product._id : (mongoose.isValidObjectId(rawItem.productId) ? rawItem.productId : null),
          variantId: mongoose.isValidObjectId(rawItem.variantId) ? rawItem.variantId : null,
          productType: 'silver',
          isOrnate,
          title,
          sku,
          hsnCode,
          imageUrl,
          variantLabel,
          metalPurity,
          metalColor,
          size,
          quantity,
          showPriceBreakup: false,
          mrp,
          unitPrice: mrp,
          gstPercentage: 0,
          gstAmount: 0,
          lineTotal,
        };
      }

      if (productType === 'gold') {
        // Gold products display full price breakup
        const priceBreakup = buildGoldBreakupFromInputs(rawItem.priceBreakup || {}, variant, product);
        const unitPrice = priceBreakup.subtotal;
        const lineTaxable = round2(unitPrice * quantity);
        const lineGst = round2(priceBreakup.gstAmount * quantity);
        const lineTotal = round2(priceBreakup.unitFinalPrice * quantity);

        goldTaxableSubtotal = round2(goldTaxableSubtotal + lineTaxable);
        gstTotal = round2(gstTotal + lineGst);

        return {
          productId: product ? product._id : (mongoose.isValidObjectId(rawItem.productId) ? rawItem.productId : null),
          variantId: mongoose.isValidObjectId(rawItem.variantId) ? rawItem.variantId : null,
          productType: 'gold',
          isOrnate: false,
          title,
          sku,
          hsnCode,
          imageUrl,
          variantLabel,
          metalPurity,
          metalColor,
          size,
          quantity,
          showPriceBreakup: true,
          priceBreakup,
          mrp: priceBreakup.unitFinalPrice,
          unitPrice,
          gstPercentage: priceBreakup.gstPercentage,
          gstAmount: lineGst,
          lineTotal,
        };
      }

      // Loose Diamond item
      const unitPrice = round2(
        rawItem.unitPrice ?? rawItem.mrp ?? product?.pricing?.salePrice ?? product?.price ?? 0
      );
      const gstPercentage = round2(rawItem.gstPercentage ?? product?.pricing?.gstPercentage ?? 3);
      const lineTaxable = round2(unitPrice * quantity);
      const lineGst = round2((lineTaxable * gstPercentage) / 100);
      const lineTotal = round2(lineTaxable + lineGst);

      diamondSubtotal = round2(diamondSubtotal + lineTaxable);
      gstTotal = round2(gstTotal + lineGst);

      return {
        productId: product ? product._id : (mongoose.isValidObjectId(rawItem.productId) ? rawItem.productId : null),
        variantId: null,
        productType: 'diamond',
        isOrnate: false,
        title,
        sku,
        hsnCode: hsnCode || '7102',
        imageUrl,
        variantLabel,
        metalPurity: '',
        metalColor: '',
        size: '',
        quantity,
        showPriceBreakup: false,
        mrp: unitPrice,
        unitPrice,
        gstPercentage,
        gstAmount: lineGst,
        lineTotal,
      };
    });

    const subtotal = round2(goldTaxableSubtotal + silverMrpSubtotal + diamondSubtotal);
    const discount = round2(Math.max(0, Number(payload.pricing?.discount ?? payload.discount ?? 0)));
    const shipping = round2(Math.max(0, Number(payload.pricing?.shipping ?? payload.shipping ?? 0)));
    const grandTotal = round2(Math.max(0, subtotal - discount + gstTotal + shipping));

    const paymentStatus = ['unpaid', 'partially_paid', 'paid'].includes(payload.payment?.status)
      ? payload.payment.status
      : (payload.status === 'paid' ? 'paid' : 'unpaid');
    const paidAmount = round2(
      paymentStatus === 'paid'
        ? (payload.payment?.paidAmount ?? grandTotal)
        : Math.max(0, Number(payload.payment?.paidAmount ?? 0))
    );

    const invoiceStatus = ['draft', 'issued', 'paid', 'cancelled'].includes(payload.status)
      ? payload.status
      : (paymentStatus === 'paid' ? 'paid' : 'issued');

    const setting = await this.getSettingDoc();
    const b = setting?.businessDetails || {};

    return {
      ...(payload.invoiceNumber ? { invoiceNumber: String(payload.invoiceNumber).trim() } : {}),
      orderId: mongoose.isValidObjectId(payload.orderId) ? payload.orderId : null,
      orderNumber: String(payload.orderNumber || '').trim(),
      invoiceType: ['tax_invoice', 'proforma', 'retail_invoice'].includes(payload.invoiceType)
        ? payload.invoiceType
        : 'tax_invoice',
      invoiceDate: payload.invoiceDate ? new Date(payload.invoiceDate) : new Date(),
      dueDate: payload.dueDate ? new Date(payload.dueDate) : null,
      status: invoiceStatus,
      seller: {
        companyName: String(payload.seller?.companyName ?? b.companyName ?? '').trim(),
        gstNumber: String(payload.seller?.gstNumber ?? b.gstCode ?? '').trim().toUpperCase(),
        panNumber: String(payload.seller?.panNumber ?? b.panCode ?? '').trim().toUpperCase(),
        email: String(payload.seller?.email ?? b.emailAddress ?? '').trim(),
        phone: String(payload.seller?.phone ?? b.mobileNumber ?? '').trim(),
        address: String(payload.seller?.address ?? b.storeAddress ?? '').trim(),
      },
      customer: {
        userId: mongoose.isValidObjectId(payload.customer?.userId) ? payload.customer.userId : null,
        name: customerName,
        phone: String(payload.customer?.phone || '').trim(),
        email: String(payload.customer?.email || '').trim(),
        gstNumber: String(payload.customer?.gstNumber || '').trim().toUpperCase(),
        billingAddress: String(payload.customer?.billingAddress || '').trim(),
        shippingAddress: String(payload.customer?.shippingAddress || '').trim(),
      },
      bankDetails: {
        accountHolderName: String(payload.bankDetails?.accountHolderName ?? b.companyName ?? '').trim(),
        bankName: String(payload.bankDetails?.bankName ?? b.bankName ?? '').trim(),
        accountNumber: String(payload.bankDetails?.accountNumber ?? b.bankAccountNumber ?? '').trim(),
        ifscCode: String(payload.bankDetails?.ifscCode ?? b.ifscCode ?? '').trim().toUpperCase(),
        branchName: String(payload.bankDetails?.branchName || '').trim(),
      },
      items: normalizedItems,
      pricing: {
        goldTaxableSubtotal,
        silverMrpSubtotal,
        diamondSubtotal,
        subtotal,
        discount,
        shipping,
        gstTotal,
        grandTotal,
      },
      payment: {
        method: ['cash', 'bank_transfer', 'upi', 'card', 'online', 'cod', 'other'].includes(payload.payment?.method)
          ? payload.payment.method
          : 'bank_transfer',
        status: invoiceStatus === 'paid' ? 'paid' : paymentStatus,
        paidAmount,
        reference: String(payload.payment?.reference || '').trim(),
      },
      termsAndConditions: String(
        payload.termsAndConditions !== undefined ? payload.termsAndConditions : DEFAULT_INVOICE_TERMS
      ).trim(),
      notes: String(payload.notes || '').trim(),
    };
  }

  // ------------------------------- create invoice ----------------------------
  async create(payload = {}, userId = null) {
    const data = await this.buildNormalizedInvoiceData(payload);

    if (data.invoiceNumber) {
      const existing = await Invoice.findOne({
        invoiceNumber: data.invoiceNumber,
        'meta.deletedAt': null,
      }).lean();
      if (existing) {
        throw new ApiError(409, `Invoice number "${data.invoiceNumber}" already exists`);
      }
    }

    if (userId && mongoose.isValidObjectId(userId)) {
      data.meta = { createdBy: userId, updatedBy: userId };
    }

    return await Invoice.create(data);
  }

  // ------------------------------- get all invoices ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status && queryParams.status !== 'all') {
      filter.status = queryParams.status;
    }

    if (queryParams.invoiceType && queryParams.invoiceType !== 'all') {
      filter.invoiceType = queryParams.invoiceType;
    }

    const search = String(queryParams.search || '').trim();
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [
        { invoiceNumber: rx },
        { 'customer.name': rx },
        { 'customer.phone': rx },
        { 'customer.email': rx },
        { 'customer.gstNumber': rx },
        { 'seller.gstNumber': rx },
        { 'items.title': rx },
        { 'items.sku': rx },
      ];
    }

    const [items, total, summaryAgg] = await Promise.all([
      Invoice.find(filter)
        .sort({ invoiceDate: -1, 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Invoice.countDocuments(filter),
      Invoice.aggregate([
        { $match: { 'meta.deletedAt': null } },
        {
          $group: {
            _id: null,
            totalInvoices: { $sum: 1 },
            totalBilled: {
              $sum: {
                $cond: [{ $ne: ['$status', 'cancelled'] }, '$pricing.grandTotal', 0],
              },
            },
            paidCount: { $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 1, 0] } },
            issuedCount: { $sum: { $cond: [{ $eq: ['$status', 'issued'] }, 1, 0] } },
            draftCount: { $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] } },
          },
        },
      ]),
    ]);

    const summary = summaryAgg?.[0] || {
      totalInvoices: 0,
      totalBilled: 0,
      paidCount: 0,
      issuedCount: 0,
      draftCount: 0,
    };

    return {
      items,
      pagination: getPaginationMeta(total, page, limit),
      summary,
    };
  }

  // ------------------------------- get one invoice ----------------------------
  async getOne(id) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid invoice ID');
    }
    const invoice = await Invoice.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!invoice) {
      throw new ApiError(404, 'Invoice not found');
    }
    return invoice;
  }

  // ------------------------------- update invoice ----------------------------
  async update(id, payload = {}, userId = null) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid invoice ID');
    }
    const existing = await Invoice.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!existing) {
      throw new ApiError(404, 'Invoice not found');
    }

    const data = await this.buildNormalizedInvoiceData({
      ...payload,
      invoiceNumber: payload.invoiceNumber || existing.invoiceNumber,
    });

    if (data.invoiceNumber && data.invoiceNumber !== existing.invoiceNumber) {
      const duplicate = await Invoice.findOne({
        invoiceNumber: data.invoiceNumber,
        _id: { $ne: id },
        'meta.deletedAt': null,
      }).lean();
      if (duplicate) {
        throw new ApiError(409, `Invoice number "${data.invoiceNumber}" already exists`);
      }
    }

    const updateDoc = { $set: data };
    if (userId && mongoose.isValidObjectId(userId)) {
      updateDoc.$set['meta.updatedBy'] = userId;
    }

    const updated = await Invoice.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      updateDoc,
      { returnDocument: 'after', runValidators: true }
    ).lean();

    return updated;
  }

  // ------------------------------- update invoice status ----------------------------
  async updateStatus(id, status, userId = null) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid invoice ID');
    }
    if (!['draft', 'issued', 'paid', 'cancelled'].includes(status)) {
      throw new ApiError(400, 'Invalid invoice status');
    }

    const existing = await Invoice.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!existing) {
      throw new ApiError(404, 'Invoice not found');
    }

    const updates = { status };
    if (status === 'paid') {
      updates['payment.status'] = 'paid';
      updates['payment.paidAmount'] = existing.pricing?.grandTotal || 0;
    }
    if (userId && mongoose.isValidObjectId(userId)) {
      updates['meta.updatedBy'] = userId;
    }

    return await Invoice.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: updates },
      { returnDocument: 'after' }
    ).lean();
  }

  // ------------------------------- generate invoice PDF ----------------------------
  async generatePdf(id) {
    const invoice = await this.getOne(id);
    const setting = await this.getSettingDoc();
    const brandPrefix = getCompanyPrefix(setting);
    const safeInvNum = String(invoice.invoiceNumber || 'INVOICE').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${brandPrefix}_INVOICE_${safeInvNum}.pdf`;
    const pdfBuffer = await generateCustomInvoicePDF(invoice, { setting });
    return { invoice, pdfBuffer, filename };
  }

  // ------------------------------- soft delete invoice ----------------------------
  async delete(id, userId = null) {
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'Invalid invoice ID');
    }
    const deleted = await Invoice.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      {
        $set: {
          'meta.deletedAt': new Date(),
          ...(userId && mongoose.isValidObjectId(userId) ? { 'meta.deletedBy': userId } : {}),
        },
      },
      { returnDocument: 'after' }
    );
    if (!deleted) {
      throw new ApiError(404, 'Invoice not found');
    }
    return { message: 'Invoice deleted successfully' };
  }

  // ------------------------------- bulk delete invoices ----------------------------
  async bulkDelete(ids = [], userId = null) {
    const validIds = (Array.isArray(ids) ? ids : []).filter((id) => mongoose.isValidObjectId(id));
    if (validIds.length === 0) {
      throw new ApiError(400, 'Valid invoice IDs are required');
    }

    const result = await Invoice.updateMany(
      { _id: { $in: validIds }, 'meta.deletedAt': null },
      {
        $set: {
          'meta.deletedAt': new Date(),
          ...(userId && mongoose.isValidObjectId(userId) ? { 'meta.deletedBy': userId } : {}),
        },
      }
    );
    return {
      deletedCount: result.modifiedCount,
      message: `${result.modifiedCount} invoice(s) deleted successfully`,
    };
  }
}

module.exports = new InvoiceService();
