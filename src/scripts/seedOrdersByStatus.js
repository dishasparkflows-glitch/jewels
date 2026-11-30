const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const mongoose = require('mongoose');
const connectDB = require('../config/db');
const Order = require('../modules/order/order.model');
const User = require('../modules/user/user.model');
const Product = require('../modules/product/product.model');
const { calculateOrderPricing } = require('../modules/order/order.utils');

const ORDER_STATUSES = [
  'pending',
  'processing',
  'accepted',
  'shipped',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'returned',
];

const SAMPLE_ADDRESSES = [
  {
    firstName: 'Disha',
    lastName: 'Radadiya',
    email: 'disharadadiya11@gmail.com',
    phone: '9825032534',
    addressLine: '402, Sapphire Heights, Vesu Canal Road',
    apartment: 'Wing B, Flat 402',
    city: 'Surat',
    state: 'Gujarat',
    postalCode: '395007',
    country: 'India',
  },
  {
    firstName: 'Prit',
    lastName: 'Customer',
    email: 'p@gmail.com',
    phone: '7600993282',
    addressLine: '18, CG Road, Near Navrangpura Circle',
    apartment: '2nd Floor, Orbit Residency',
    city: 'Ahmedabad',
    state: 'Gujarat',
    postalCode: '380009',
    country: 'India',
  },
  {
    firstName: 'Ananya',
    lastName: 'Mehta',
    email: 'ananya.mehta@example.com',
    phone: '9876543210',
    addressLine: '74, Pali Hill, Bandra West',
    apartment: 'Sea Breeze Apt 9B',
    city: 'Mumbai',
    state: 'Maharashtra',
    postalCode: '400050',
    country: 'India',
  },
  {
    firstName: 'Rohan',
    lastName: 'Kapoor',
    email: 'rohan.kapoor@example.com',
    phone: '9811223344',
    addressLine: 'B-29, Defence Colony',
    apartment: 'Ground Floor',
    city: 'New Delhi',
    state: 'Delhi',
    postalCode: '110024',
    country: 'India',
  },
];

const METAL_OPTIONS = ['Yellow Gold', 'Rose Gold', 'White Gold', '18KT Yellow Gold'];
const SIZE_OPTIONS = ['12', '14', '16', 'Free Size'];

function hoursAgo(hours) {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

function buildStatusConfig(status, pricingTotal, adminId, userId, index) {
  const placedAt = hoursAgo((index + 1) * 18);
  const acceptedAt = new Date(placedAt.getTime() + 2 * 60 * 60 * 1000);
  const shippedAt = new Date(placedAt.getTime() + 8 * 60 * 60 * 1000);
  const deliveredAt = new Date(placedAt.getTime() + 36 * 60 * 60 * 1000);
  const cancelledAt = new Date(placedAt.getTime() + 3 * 60 * 60 * 1000);

  const baseTimeline = {
    placed: { at: placedAt, by: userId || null },
    accepted: { at: null, by: null },
    cancelled: { at: null, by: null },
    shipped: { at: null, by: null },
    delivered: { at: null, by: null },
  };

  switch (status) {
    case 'pending':
      return {
        placedAt,
        paymentMethod: 'cod',
        codFee: 500,
        payment: {
          method: 'cod',
          provider: 'cod',
          status: 'pending',
          transactionId: null,
          gatewayOrderId: null,
          paymentMode: 'COD',
          paidAt: null,
        },
        paidAmount: 0,
        logisticsProvider: null,
        shiprocketInfo: { status: 'not_started' },
        orderTimeline: baseTimeline,
        notes: 'Seeded pending order awaiting confirmation.',
      };

    case 'processing':
      return {
        placedAt,
        paymentMethod: 'online',
        codFee: 0,
        payment: {
          method: 'online',
          provider: 'razorpay',
          status: 'paid',
          transactionId: 'pay_seed_proc_002',
          gatewayOrderId: 'order_seed_proc_002',
          paymentMode: 'UPI',
          paidAt: placedAt,
        },
        paidAmount: pricingTotal,
        logisticsProvider: null,
        shiprocketInfo: { status: 'not_started' },
        orderTimeline: {
          ...baseTimeline,
          accepted: { at: acceptedAt, by: adminId },
        },
        notes: 'Seeded order currently under quality inspection & crafting.',
      };

    case 'accepted':
      return {
        placedAt,
        paymentMethod: 'online',
        codFee: 0,
        payment: {
          method: 'online',
          provider: 'razorpay',
          status: 'paid',
          transactionId: 'pay_seed_acpt_003',
          gatewayOrderId: 'order_seed_acpt_003',
          paymentMode: 'Credit Card',
          paidAt: placedAt,
        },
        paidAmount: pricingTotal,
        logisticsProvider: 'Shiprocket',
        shiprocketInfo: {
          status: 'creating',
          creatingSince: acceptedAt,
        },
        orderTimeline: {
          ...baseTimeline,
          accepted: { at: acceptedAt, by: adminId },
        },
        notes: 'Seeded accepted order queued for dispatch.',
      };

    case 'shipped':
      return {
        placedAt,
        paymentMethod: 'online',
        codFee: 0,
        payment: {
          method: 'online',
          provider: 'razorpay',
          status: 'paid',
          transactionId: 'pay_seed_ship_004',
          gatewayOrderId: 'order_seed_ship_004',
          paymentMode: 'NetBanking',
          paidAt: placedAt,
        },
        paidAmount: pricingTotal,
        logisticsProvider: 'Shiprocket',
        shiprocketInfo: {
          status: 'success',
          shiprocketOrderId: 'SR-900401',
          shiprocketShipmentId: 'SHP-900401',
          awbCode: 'AWB784512004',
          courierName: 'BlueDart Express',
          pickupScheduledDate: shippedAt,
        },
        orderTimeline: {
          ...baseTimeline,
          accepted: { at: acceptedAt, by: adminId },
          shipped: { at: shippedAt, by: adminId },
        },
        notes: 'Seeded shipped order in transit.',
      };

    case 'out_for_delivery':
      return {
        placedAt,
        paymentMethod: 'cod',
        codFee: 500,
        payment: {
          method: 'cod',
          provider: 'cod',
          status: 'partially_paid',
          transactionId: 'pay_seed_ofd_005',
          gatewayOrderId: 'order_seed_ofd_005',
          paymentMode: 'UPI',
          paidAt: placedAt,
        },
        paidAmount: 500,
        logisticsProvider: 'Sequel',
        shiprocketInfo: {
          status: 'success',
          shiprocketOrderId: 'SQ-900501',
          shiprocketShipmentId: 'SHP-900501',
          awbCode: 'SEQ784512005',
          courierName: 'Sequel Secure Logistics',
          pickupScheduledDate: shippedAt,
        },
        orderTimeline: {
          ...baseTimeline,
          accepted: { at: acceptedAt, by: adminId },
          shipped: { at: shippedAt, by: adminId },
        },
        notes: 'Seeded order out for delivery with courier partner.',
      };

    case 'delivered':
      return {
        placedAt,
        paymentMethod: 'online',
        codFee: 0,
        payment: {
          method: 'online',
          provider: 'razorpay',
          status: 'paid',
          transactionId: 'pay_seed_delv_006',
          gatewayOrderId: 'order_seed_delv_006',
          paymentMode: 'UPI',
          paidAt: placedAt,
        },
        paidAmount: pricingTotal,
        logisticsProvider: 'Shiprocket',
        shiprocketInfo: {
          status: 'success',
          shiprocketOrderId: 'SR-900601',
          shiprocketShipmentId: 'SHP-900601',
          awbCode: 'AWB784512006',
          courierName: 'Delhivery Air',
          pickupScheduledDate: shippedAt,
        },
        orderTimeline: {
          ...baseTimeline,
          accepted: { at: acceptedAt, by: adminId },
          shipped: { at: shippedAt, by: adminId },
          delivered: { at: deliveredAt, by: adminId },
        },
        notes: 'Seeded delivered order received by customer.',
      };

    case 'cancelled':
      return {
        placedAt,
        paymentMethod: 'online',
        codFee: 0,
        payment: {
          method: 'online',
          provider: 'razorpay',
          status: 'refunded',
          transactionId: 'pay_seed_canc_007',
          gatewayOrderId: 'order_seed_canc_007',
          paymentMode: 'Credit Card',
          paidAt: placedAt,
        },
        paidAmount: pricingTotal,
        logisticsProvider: null,
        shiprocketInfo: { status: 'cancelled' },
        orderTimeline: {
          ...baseTimeline,
          cancelled: { at: cancelledAt, by: userId || adminId },
        },
        notes: 'Seeded cancelled order — customer requested cancellation prior to dispatch.',
      };

    case 'returned':
    default:
      return {
        placedAt,
        paymentMethod: 'online',
        codFee: 0,
        payment: {
          method: 'online',
          provider: 'razorpay',
          status: 'refunded',
          transactionId: 'pay_seed_ret_008',
          gatewayOrderId: 'order_seed_ret_008',
          paymentMode: 'UPI',
          paidAt: placedAt,
        },
        paidAmount: pricingTotal,
        logisticsProvider: 'Shiprocket',
        shiprocketInfo: {
          status: 'success',
          shiprocketOrderId: 'SR-900801',
          shiprocketShipmentId: 'SHP-900801',
          awbCode: 'AWB784512008',
          courierName: 'BlueDart Reverse',
          pickupScheduledDate: shippedAt,
        },
        orderTimeline: {
          ...baseTimeline,
          accepted: { at: acceptedAt, by: adminId },
          shipped: { at: shippedAt, by: adminId },
          delivered: { at: deliveredAt, by: adminId },
        },
        notes: 'Seeded returned order — return pickup completed and refund processed.',
      };
  }
}

async function seedOrdersByStatus() {
  await connectDB();

  const [products, customerUsers, adminUser] = await Promise.all([
    Product.find({ 'meta.deletedAt': null, status: 'approved' })
      .sort({ _id: 1 })
      .limit(ORDER_STATUSES.length)
      .select('basicInfo pricing variants')
      .lean(),
    User.find({ 'meta.deletedAt': null, role: 'user' })
      .sort({ _id: 1 })
      .limit(4)
      .select('_id profile auth')
      .lean(),
    User.findOne({ 'meta.deletedAt': null, role: { $in: ['super_admin', 'admin'] } })
      .select('_id')
      .lean(),
  ]);

  if (!products.length) {
    throw new Error('No approved products found in database. Cannot build valid order items.');
  }

  const adminId = adminUser?._id || null;
  const reset = process.argv.includes('--reset');

  if (reset) {
    const delRes = await Order.deleteMany({ 'meta.deletedAt': null });
    console.log(`Cleared ${delRes.deletedCount} existing active order(s) (--reset).`);
  }

  const createdOrders = [];
  const skippedStatuses = [];

  for (let i = 0; i < ORDER_STATUSES.length; i += 1) {
    const status = ORDER_STATUSES[i];

    const alreadyExists = await Order.exists({
      orderStatus: status,
      'meta.deletedAt': null,
    });
    if (alreadyExists) {
      skippedStatuses.push(status);
      continue;
    }

    const product = products[i % products.length];
    const firstVariant = Array.isArray(product.variants) && product.variants.length > 0 ? product.variants[0] : null;
    const unitPrice = Number(product.pricing?.salePrice) || Number(firstVariant?.price) || 45000;

    const customerUser = customerUsers.length > 0 ? customerUsers[i % customerUsers.length] : null;
    const sampleAddr = SAMPLE_ADDRESSES[i % SAMPLE_ADDRESSES.length];

    const firstName = customerUser?.profile?.firstName || sampleAddr.firstName;
    const lastName = customerUser?.profile?.lastName || sampleAddr.lastName;
    const email = customerUser?.auth?.email || sampleAddr.email;
    const phone = customerUser?.profile?.phone || sampleAddr.phone;
    const countryCode = customerUser?.profile?.countryCode || '+91';

    const shippingAddress = {
      firstName,
      lastName,
      fullName: [firstName, lastName].filter(Boolean).join(' '),
      email,
      phone,
      countryCode,
      addressLine: sampleAddr.addressLine,
      apartment: sampleAddr.apartment,
      city: sampleAddr.city,
      state: sampleAddr.state,
      postalCode: sampleAddr.postalCode,
      country: sampleAddr.country,
    };

    const customer = {
      firstName,
      lastName,
      email,
      phone,
      countryCode,
    };

    const item = {
      itemType: 'product',
      refId: product._id,
      title: product.basicInfo?.title || 'Diamond Jewellery Piece',
      sku: firstVariant?.sku || product.basicInfo?.sku || `RJ-${1001 + i}`,
      price: unitPrice,
      quantity: 1,
      totalItemPrice: unitPrice,
      selectedMetal: METAL_OPTIONS[i % METAL_OPTIONS.length],
      selectedSize: SIZE_OPTIONS[i % SIZE_OPTIONS.length],
      selectedAttributes: firstVariant
        ? {
            combination: firstVariant.combination || '',
            caratWeight: firstVariant.caratWeight || null,
          }
        : null,
    };

    const isCod = status === 'pending' || status === 'out_for_delivery';
    const codFee = isCod ? 500 : 0;
    const pricing = calculateOrderPricing({
      subtotal: unitPrice,
      discount: 0,
      paymentMethod: isCod ? 'cod' : 'online',
      codFee,
    });

    const cfg = buildStatusConfig(status, pricing.total, adminId, customerUser?._id || null, i);
    pricing.paidAmount = cfg.paidAmount;

    const orderNumber = await Order.generateOrderNumber();

    const doc = await Order.create({
      orderNumber,
      userId: customerUser?._id || null,
      customer,
      shippingAddress,
      items: [item],
      pricing,
      coupon: {
        code: null,
        discountAmount: 0,
        discountType: null,
        discountValue: 0,
        couponId: null,
      },
      payment: cfg.payment,
      orderStatus: status,
      logisticsProvider: cfg.logisticsProvider,
      shiprocketInfo: cfg.shiprocketInfo,
      orderTimeline: cfg.orderTimeline,
      notes: cfg.notes,
      meta: {
        createdBy: customerUser?._id || adminId || null,
        updatedBy: adminId || null,
        createdAt: cfg.placedAt,
        updatedAt: cfg.placedAt,
        deletedAt: null,
        deletedBy: null,
      },
    });

    createdOrders.push({
      orderNumber: doc.orderNumber,
      orderStatus: doc.orderStatus,
      paymentStatus: doc.payment?.status,
      total: doc.pricing?.total,
      customer: doc.shippingAddress?.fullName,
      item: doc.items?.[0]?.title,
    });
  }

  console.log('\nSeeded Orders Summary:');
  console.table(createdOrders);
  if (skippedStatuses.length > 0) {
    console.log('Skipped statuses (already have active orders):', skippedStatuses.join(', '));
  }

  await mongoose.disconnect();
}

seedOrdersByStatus()
  .then(() => {
    console.log('✅ Status-wise order seeding completed.');
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('❌ Order seeding failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
