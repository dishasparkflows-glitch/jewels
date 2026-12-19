const mongoose = require('mongoose');
const Cart = require('./cart.model');
const Product = require('../product/product.model');
const Wishlist = require('../wishlist/wishlist.model');
const Order = require('../order/order.model');
const Return = require('../return/return.model');
const ApiError = require('../../utils/ApiError');
const {
  getPricingPopulateOptions,
  resolveAuthoritativeProductPrice,
  roundCurrency,
} = require('../product/product.utils');

const cartPopulateOptions = [
  {
    path: 'items.refId',
    select: 'basicInfo.title basicInfo.slug basicInfo.sku pricing price rate specifications stoneConfigType variants sideDiamondRows colorStoneRows sizeIds metalPurityIds metalColorIds colorImages.images.url ornate images.url image.url categoryIds menuItemIds productType isOrnate carat colorId clarityId shapeId typeId',
    populate: getPricingPopulateOptions(),
  },
];

const toObjectId = (val) => (val && mongoose.isValidObjectId(val) ? new mongoose.Types.ObjectId(val) : null);

const getAttrString = (val) => {
  if (!val) return '';
  if (typeof val === 'object' && val.name) return String(val.name).trim();
  if (typeof val === 'string' && !/^[0-9a-fA-F]{24}$/.test(val.trim())) return val.trim();
  return '';
};

class CartService {
  // ------------------------------- find or create cart ----------------------------
  async findOrCreateCart(userId) {
    if (!userId) return null;
    let userCart = await Cart.findOne({ userId });
    if (!userCart) {
      userCart = await Cart.create({ userId, items: [] });
    }
    return userCart;
  }

  // ------------------------------- format cart ----------------------------
  formatCart(cart) {
    if (!cart) {
      return {
        cartId: null,
        userId: null,
        items: [],
        totalItems: 0,
        subtotal: 0,
        shipping: 0,
        tax: 0,
        total: 0,
      };
    }

    const rawItems = cart.items || [];
    const totalItems = rawItems.length;

    const formattedItems = rawItems.map((item) => {
      const doc = item.refId && typeof item.refId === 'object' ? item.refId : null;
      const itemType = 'product';
      const refId = doc?._id || item.refId;
      const title = doc?.basicInfo?.title || '';
      const firstImg =
        doc?.colorImages?.[0]?.images?.[0] ||
        doc?.ornate?.ornateImages?.[0] ||
        doc?.images?.[0] ||
        doc?.image;
      const image = typeof firstImg === 'string' ? firstImg : firstImg?.url || '';
      const category = doc?.categoryIds?.[0]?.name || '';
      const categoryIds = (Array.isArray(doc?.categoryIds) ? doc.categoryIds : [])
        .map((cat) => String(cat?._id || cat))
        .filter(Boolean);
      const menuItemIds = (Array.isArray(doc?.menuItemIds) ? doc.menuItemIds : [])
        .map((mId) => String(mId?._id || mId))
        .filter(Boolean);
      const originalPrice = doc?.pricing?.mrp || null;

      const sa = item.selectedAttributes;
      const metalPurity = getAttrString(sa?.metalPurity);
      const metalColor = getAttrString(sa?.metalColor);
      const diamondType = getAttrString(sa?.diamondType) || doc?.typeId?.name || '';
      const diamondShape = getAttrString(sa?.diamondShape) || doc?.shapeId?.name || '';
      const diamondClarity = getAttrString(sa?.diamondClarity) || doc?.clarityId?.name || '';
      const diamondColor = getAttrString(sa?.diamondColor) || doc?.colorId?.name || '';
      const sizeVal = getAttrString(sa?.size) || (typeof sa?.sizeRange === 'string' ? sa.sizeRange : '') || item.selectedSize || '';
      const caratWeight = sa?.caratWeight != null
        ? Number(sa.caratWeight)
        : (doc?.carat != null ? Number(doc.carat) : null);

      const pPurity = (metalPurity || '').replace(/\s*gold$/i, '').trim();
      const selectedMetal = item.selectedMetal || (pPurity && metalColor ? `${pPurity} ${metalColor}` : [metalPurity, metalColor].filter(Boolean).join(' '));
      const qty = Math.max(1, Number(item.quantity) || 1);

      const hasDiamondSpecs = Boolean(
        diamondType || diamondShape || diamondClarity || diamondColor || caratWeight != null
      );
      const selectedAttributes = (sa || hasDiamondSpecs) ? {
        metalPurity,
        metalColor,
        diamondType,
        diamondShape,
        diamondClarity,
        diamondColor,
        caratWeight,
        size: sizeVal,
        sizeRange: sa?.sizeRange || null,
      } : undefined;

      const authoritative = doc
        ? resolveAuthoritativeProductPrice(doc, {
            selectedAttributes: sa || selectedAttributes,
            selectedSize: item.selectedSize || sizeVal || sa?.size || '',
          })
        : null;
      const unitPrice = authoritative && authoritative.unitPrice > 0
        ? authoritative.unitPrice
        : roundCurrency(item.price);
      const sku = authoritative?.sku || doc?.basicInfo?.sku || '';
      const itemTotal = roundCurrency(unitPrice * qty);

      const slug =
        doc?.basicInfo?.slug ||
        (title ? title.toLowerCase().trim().replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '') : '');

      return {
        _id: item._id || refId,
        id: refId,
        refId,
        itemType,
        ...(doc?.productType ? { productType: doc.productType } : {}),
        title,
        sku,
        slug,
        price: unitPrice,
        totalItemPrice: itemTotal,
        originalPrice,
        image,
        category,
        categoryIds,
        menuItemIds,
        quantity: qty,
        selectedMetal,
        selectedSize: sizeVal || '',
        selectedAttributes,
        addedAt: item.addedAt,
      };
    });

    const subtotal = roundCurrency(
      formattedItems.reduce((sum, item) => sum + (Number(item.totalItemPrice) || 0), 0)
    );
    const shipping = subtotal > 5000 || subtotal === 0 ? 0 : 250;
    const tax = Math.round(subtotal * 0.03); // 3% GST on fine jewellery in India
    const total = roundCurrency(subtotal + shipping + tax);

    return {
      cartId: cart._id,
      userId: cart.userId,
      items: formattedItems,
      totalItems,
      subtotal,
      shipping,
      tax,
      total,
    };
  }

  // ------------------------------- consolidate cart items ----------------------------
  consolidateCartItems(cart) {
    if (!cart?.items?.length) return false;
    const map = new Map();
    let hasDuplicates = false;

    for (const item of cart.items) {
      const refKey = String(item.refId?._id || item.refId || '');
      if (!refKey) continue;

      if (map.has(refKey)) {
        hasDuplicates = true;
        const existing = map.get(refKey);
        existing.quantity += (Number(item.quantity) || 1);
        if (item.selectedAttributes) existing.selectedAttributes = item.selectedAttributes;
        if (item.selectedSize) existing.selectedSize = item.selectedSize;
        if (item.selectedMetal) existing.selectedMetal = item.selectedMetal;
        const doc = item.refId && typeof item.refId === 'object' ? item.refId : (existing.refId && typeof existing.refId === 'object' ? existing.refId : null);
        const authoritative = doc
          ? resolveAuthoritativeProductPrice(doc, {
              selectedAttributes: existing.selectedAttributes,
              selectedSize: existing.selectedSize,
            })
          : null;
        if (authoritative && authoritative.unitPrice > 0) {
          existing.price = authoritative.unitPrice;
        }
        existing.totalItemPrice = roundCurrency((Number(existing.price) || 0) * existing.quantity);
      } else {
        map.set(refKey, item);
      }
    }

    if (hasDuplicates) {
      cart.items = Array.from(map.values());
      return true;
    }
    return false;
  }

  // ------------------------------- get cart ----------------------------
  async getCart({ userId } = {}) {
    if (!userId) return this.formatCart(null);

    let cart = await Cart.findOne({ userId }).populate(cartPopulateOptions);

    if (!cart) {
      cart = await this.findOrCreateCart(userId);
    } else if (this.consolidateCartItems(cart)) {
      await cart.save();
      await cart.populate(cartPopulateOptions);
    }

    return this.formatCart(cart);
  }

  // ------------------------------- upsert cart item helper ----------------------------
  /**
   * Resolves a product or diamond item, normalizes its selected attributes,
   * and merges it into the provided Mongoose cart document.
   */
  async upsertCartItem(cart, {
    refId,
    itemType = 'product',
    quantity = 1,
    selectedMetal,
    selectedSize,
    selectedAttributes,
    throwOnInvalid = true,
  } = {}) {
    const rawRefId = String(refId || '').trim();
    if (!rawRefId || !mongoose.Types.ObjectId.isValid(rawRefId)) {
      if (throwOnInvalid) throw new ApiError(400, 'A valid reference ID is required');
      return false;
    }

    const parsedQty = Math.max(1, parseInt(quantity, 10) || 1);
    const resolvedItemType = 'product';

    const found = await Product.findOne({ _id: rawRefId, 'meta.deletedAt': null })
      .populate(getPricingPopulateOptions())
      .lean();
    if (!found) {
      if (throwOnInvalid) throw new ApiError(404, 'Product not found');
      return false;
    }

    // Resolve & normalize selected attributes before pricing so variant and size rules match DB records
    let resolvedAttributes = null;
    if (selectedAttributes && typeof selectedAttributes === 'object') {
      const hasValues = Object.values(selectedAttributes).some(
        (v) => v !== null && v !== undefined && v !== ''
      );
      if (hasValues) {
        resolvedAttributes = { ...selectedAttributes };
      }
    }

    const hasTopLevelSpecs = Boolean(
      found?.typeId || found?.shapeId || found?.colorId || found?.clarityId || found?.carat != null
    );
    const isGold = found?.productType === 'gold';
    if (isGold || resolvedAttributes || hasTopLevelSpecs) {
      const firstVariant = found?.variants?.[0] || null;
      const firstCenterRow = found?.centerDiamondRows?.[0] || null;

      const resolveAttrVal = (val, idVal, fallbackVal) => {
        if (typeof val === 'string' && val.trim() && !mongoose.isValidObjectId(val.trim())) {
          return val.trim();
        }
        if (typeof val === 'object' && val?.name && typeof val.name === 'string') {
          return val.name.trim();
        }
        if (!val && !idVal && typeof fallbackVal === 'object' && fallbackVal?.name) {
          return String(fallbackVal.name).trim();
        }
        const effectiveId = idVal || (val && mongoose.isValidObjectId(val) ? val : null) || fallbackVal?._id || fallbackVal;
        return toObjectId(effectiveId);
      };

      resolvedAttributes = {
        metalPurity: resolveAttrVal(resolvedAttributes?.metalPurity, resolvedAttributes?.metalPurityId, firstVariant?.metalPurityId || found?.metalPurityIds?.[0]),
        metalColor: resolveAttrVal(resolvedAttributes?.metalColor, resolvedAttributes?.metalColorId, firstVariant?.metalColorId || found?.metalColorIds?.[0]),
        diamondType: resolveAttrVal(resolvedAttributes?.diamondType, resolvedAttributes?.diamondTypeId, firstVariant?.diamondTypeId || firstCenterRow?.diamondTypeId || found?.typeId),
        diamondShape: resolveAttrVal(resolvedAttributes?.diamondShape, resolvedAttributes?.diamondShapeId, firstVariant?.diamondShapeId || firstCenterRow?.diamondShapeId || found?.shapeId),
        diamondClarity: resolveAttrVal(resolvedAttributes?.diamondClarity, resolvedAttributes?.diamondClarityId, firstVariant?.diamondClarityId || firstCenterRow?.diamondClarityId || found?.clarityId),
        diamondColor: resolveAttrVal(resolvedAttributes?.diamondColor, resolvedAttributes?.diamondColorId, firstVariant?.diamondColorId || firstCenterRow?.diamondColorId || found?.colorId),
        caratWeight: resolvedAttributes?.caratWeight != null ? Number(resolvedAttributes.caratWeight) : (firstVariant?.caratWeight ?? firstCenterRow?.caratWeight ?? found?.carat ?? null),
        sizeRange: resolvedAttributes?.sizeRange || (typeof resolvedAttributes?.size === 'string' && !mongoose.isValidObjectId(resolvedAttributes.size) ? resolvedAttributes.size : null),
        size: resolveAttrVal(resolvedAttributes?.size, resolvedAttributes?.sizeId, null),
      };
    }

    const resolvedSelectedMetal = selectedMetal || (
      resolvedAttributes?.metalColor && resolvedAttributes?.metalPurity
        ? `${resolvedAttributes.metalPurity} ${resolvedAttributes.metalColor}`
        : (resolvedAttributes?.metalColor || resolvedAttributes?.metalPurity || '')
    );
    const resolvedSelectedSize = selectedSize || (
      typeof resolvedAttributes?.size === 'string' ? resolvedAttributes.size : (resolvedAttributes?.sizeRange || '')
    );

    const { unitPrice: resolvedPrice } = resolveAuthoritativeProductPrice(found, {
      selectedAttributes: resolvedAttributes,
      selectedSize: resolvedSelectedSize || resolvedAttributes?.size || '',
    });
    if (resolvedPrice <= 0) {
      if (throwOnInvalid) throw new ApiError(400, 'Product price is unavailable');
      return false;
    }
    const resolvedTotal = roundCurrency(resolvedPrice * parsedQty);

    // Merge if same item already exists in cart, else push new item
    const existingIndex = cart.items.findIndex((item) => {
      const itemRefId = item.refId?._id || item.refId;
      return String(itemRefId) === rawRefId;
    });

    if (existingIndex > -1) {
      const nextQty = cart.items[existingIndex].quantity + parsedQty;
      cart.items[existingIndex].itemType = resolvedItemType;
      cart.items[existingIndex].refId = rawRefId;
      cart.items[existingIndex].quantity = nextQty;
      cart.items[existingIndex].price = resolvedPrice;
      cart.items[existingIndex].totalItemPrice = roundCurrency(resolvedPrice * nextQty);
      if (resolvedAttributes) {
        cart.items[existingIndex].selectedAttributes = resolvedAttributes;
      }
      if (resolvedSelectedMetal) {
        cart.items[existingIndex].selectedMetal = resolvedSelectedMetal;
      }
      if (resolvedSelectedSize) {
        cart.items[existingIndex].selectedSize = resolvedSelectedSize;
      }
    } else {
      cart.items.push({
        itemType: resolvedItemType,
        refId: rawRefId,
        quantity: parsedQty,
        selectedMetal: resolvedSelectedMetal,
        selectedSize: resolvedSelectedSize,
        selectedAttributes: resolvedAttributes || undefined,
        price: resolvedPrice,
        totalItemPrice: resolvedTotal,
        addedAt: new Date(),
      });
    }

    return true;
  }

  // ------------------------------- merge guest cart ----------------------------
  async mergeCart({ userId, items = [] } = {}) {
    if (!userId) {
      throw new ApiError(401, 'Please log in to merge your cart');
    }

    const cart = await this.findOrCreateCart(userId);
    if (!cart) {
      throw new ApiError(500, 'Failed to initialize cart');
    }

    cart.userId = userId;
    let modified = false;

    if (Array.isArray(items) && items.length > 0) {
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const refId = item.refId?._id || item.refId || item._id || item.id;
        const didUpsert = await this.upsertCartItem(cart, {
          refId,
          itemType: 'product',
          quantity: item.quantity,
          selectedMetal: item.selectedMetal,
          selectedSize: item.selectedSize,
          selectedAttributes: item.selectedAttributes,
          throwOnInvalid: false,
        });
        if (didUpsert) modified = true;
      }
    }

    if (modified) {
      await cart.save();
    }
    await cart.populate(cartPopulateOptions);
    return this.formatCart(cart);
  }

  // ------------------------------- add to cart ----------------------------
  async addToCart({
    userId,
    refId,
    itemType = 'product',
    quantity = 1,
    selectedMetal,
    selectedSize,
    selectedAttributes,
  } = {}) {
    if (!userId) {
      throw new ApiError(401, 'Please log in to add items to your cart');
    }

    const cart = await this.findOrCreateCart(userId);
    if (!cart) {
      throw new ApiError(500, 'Failed to initialize cart');
    }

    cart.userId = userId;
    await this.upsertCartItem(cart, {
      refId,
      itemType,
      quantity,
      selectedMetal,
      selectedSize,
      selectedAttributes,
      throwOnInvalid: true,
    });

    await cart.save();
    await cart.populate(cartPopulateOptions);
    return this.formatCart(cart);
  }

  // ------------------------------- update quantity ----------------------------
  async updateQuantity({ userId, refId, quantity } = {}) {
    const refIdStr = String(refId || '').trim();
    if (!refIdStr || !mongoose.Types.ObjectId.isValid(refIdStr)) {
      throw new ApiError(400, 'A valid reference ID is required');
    }
    if (!userId) throw new ApiError(401, 'Please log in to update cart items');

    const newQty = parseInt(quantity, 10);
    const cart = await this.findOrCreateCart(userId);
    if (!cart) throw new ApiError(404, 'Cart not found');

    const index = cart.items.findIndex(
      (item) => String(item.refId?._id || item.refId) === refIdStr
    );

    if (index === -1) {
      throw new ApiError(404, 'Item not found in cart');
    }

    if (newQty <= 0) {
      cart.items.splice(index, 1);
    } else {
      const targetItem = cart.items[index];
      const dbProduct = await Product.findOne({ _id: refIdStr, 'meta.deletedAt': null })
        .populate(getPricingPopulateOptions())
        .lean();
      if (!dbProduct) {
        throw new ApiError(404, 'Product not found');
      }
      const { unitPrice } = resolveAuthoritativeProductPrice(dbProduct, {
        selectedAttributes: targetItem.selectedAttributes,
        selectedSize: targetItem.selectedSize,
      });
      if (unitPrice <= 0) {
        throw new ApiError(400, 'Product price is unavailable');
      }
      targetItem.quantity = newQty;
      targetItem.price = unitPrice;
      targetItem.totalItemPrice = roundCurrency(unitPrice * newQty);
    }

    await cart.save();
    return { totalItems: cart.items.length };
  }

  // ------------------------------- remove item ----------------------------
  async removeItem({ userId, refId } = {}) {
    const refIdStr = String(refId || '').trim();
    if (!refIdStr || !mongoose.Types.ObjectId.isValid(refIdStr)) {
      throw new ApiError(400, 'A valid reference ID is required');
    }
    if (!userId) throw new ApiError(401, 'Please log in to remove cart items');

    const cart = await this.findOrCreateCart(userId);
    if (!cart) return this.formatCart(null);

    cart.items = cart.items.filter(
      (item) => String(item.refId?._id || item.refId) !== refIdStr
    );

    await cart.save();
    await cart.populate(cartPopulateOptions);
    return this.formatCart(cart);
  }

  // ------------------------------- clear cart ----------------------------
  async clearCart({ userId } = {}) {
    if (!userId) return this.formatCart(null);
    const cart = await this.findOrCreateCart(userId);
    if (cart) {
      cart.items = [];
      await cart.save();
      return this.formatCart(cart);
    }
    return this.formatCart(null);
  }

  // ------------------------------- get counts ----------------------------
  async getCounts({ userId, userEmail } = {}) {
    let cartCount = 0;
    let wishlistCount = 0;
    let orderCount = 0;
    let returnOrderCount = 0;

    if (userId) {
      const uId = mongoose.isValidObjectId(userId) ? new mongoose.Types.ObjectId(userId) : userId;
      const orderFilter = { 'meta.deletedAt': null };
      if (userEmail) {
        const escapedEmail = String(userEmail).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');
        orderFilter.$or = [
          { userId: uId },
          { 'customer.email': emailRegex },
          { 'shippingAddress.email': emailRegex },
        ];
      } else {
        orderFilter.userId = uId;
      }

      const returnFilter = {
        $or: [{ userId: uId }],
      };
      if (userEmail) {
        const escapedEmail = String(userEmail).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');
        returnFilter.$or.push({ 'customer.email': emailRegex });
      }

      const [cart, wishlist, ordersCount, returnsCount] = await Promise.all([
        Cart.findOne({ userId: uId }).select('items.quantity').lean(),
        Wishlist.findOne({ userId: uId }).select('items').lean(),
        Order.countDocuments(orderFilter),
        Return.countDocuments(returnFilter),
      ]);

      cartCount = cart?.items?.length || 0;
      wishlistCount = wishlist?.items?.length || 0;
      orderCount = ordersCount || 0;
      returnOrderCount = returnsCount || 0;
    }

    return {
      cartCount,
      wishlistCount,
      orderCount,
      returnOrderCount,
      totalItems: cartCount,
    };
  }
}

module.exports = new CartService();
