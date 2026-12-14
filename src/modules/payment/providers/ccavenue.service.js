const crypto = require('crypto');
const BasePaymentProvider = require('./base.provider');
const Order = require('../../order/order.model');
const { generateOrderAccessToken } = require('../../order/order.utils');
const ApiError = require('../../../utils/ApiError');
const { URL } = require('../../../config/constants');
const { getTenantPaymentConfig } = require('../../../utils/tenantCredentials');

class CCAvenueService extends BasePaymentProvider {
  constructor() {
    super('ccavenue', 'CCAvenue');
    this.iv = Buffer.from([
      0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07,
      0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f,
    ]);
  }

  async _getCreds() {
    const cfg = await getTenantPaymentConfig();
    return cfg.ccavenue;
  }

  // ------------------------------- check if ccavenue configured ----------------------------
  async isConfigured() {
    const { merchantId, accessCode, workingKey } = await this._getCreds();
    return Boolean(merchantId && accessCode && workingKey);
  }

  // ------------------------------- get ccavenue public config ----------------------------
  async getPublicConfig() {
    const { accessCode, url } = await this._getCreds();
    return {
      id: this.name,
      name: this.displayName,
      supportsCards: true,
      supportsUPI: true,
      supportsNetBanking: true,
      accessCode,
      gatewayUrl: url,
    };
  }

  async getKey(workingKeyOverride) {
    const workingKey = workingKeyOverride || (await this._getCreds()).workingKey;
    if (!workingKey) {
      throw new ApiError(500, 'CCAVENUE_WORKING_KEY is not configured');
    }
    const hash = crypto.createHash('md5');
    hash.update(workingKey);
    return hash.digest();
  }

  // ------------------------------- encrypt ccavenue data ----------------------------
  async encrypt(plainText, workingKeyOverride) {
    const key = await this.getKey(workingKeyOverride);
    const cipher = crypto.createCipheriv('aes-128-cbc', key, this.iv);
    let encoded = cipher.update(plainText, 'utf8', 'hex');
    encoded += cipher.final('hex');
    return encoded;
  }

  // ------------------------------- decrypt ccavenue response ----------------------------
  async decrypt(encResp, workingKeyOverride) {
    if (!encResp) {
      throw new ApiError(400, 'Missing encrypted CCAvenue response');
    }
    const key = await this.getKey(workingKeyOverride);
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, this.iv);
    let decoded = decipher.update(encResp, 'hex', 'utf8');
    decoded += decipher.final('utf8');
    return decoded;
  }

  parseResponse(decryptedText) {
    const result = {};
    if (!decryptedText) return result;

    const parts = decryptedText.split('&');
    for (const part of parts) {
      const idx = part.indexOf('=');
      if (idx !== -1) {
        const key = part.substring(0, idx).trim();
        const rawVal = part.substring(idx + 1);
        try {
          result[key] = decodeURIComponent(rawVal.replace(/\+/g, ' '));
        } catch {
          result[key] = rawVal;
        }
      }
    }
    return result;
  }

  async decryptAndParse(encResp) {
    const decryptedText = await this.decrypt(encResp);
    return this.parseResponse(decryptedText);
  }

  async buildPaymentRequest({
    orderNumber,
    amount,
    currency = 'INR',
    redirectUrl,
    cancelUrl,
    billing = {},
    delivery = {},
    customParams = {},
  }) {
    const { merchantId, accessCode, workingKey, url: gatewayUrl } = await this._getCreds();

    if (!merchantId || !accessCode) {
      throw new ApiError(500, 'CCAvenue merchant ID or access code is missing');
    }

    const formattedAmount = Number(amount).toFixed(2);
    const backendUrl = URL?.BACKEND_URL || 'http://localhost:5000';

    const defaultRedirectUrl = `${backendUrl}/api/payments/ccavenue/response`;
    const defaultCancelUrl = `${backendUrl}/api/payments/ccavenue/response`;

    const params = {
      merchant_id: merchantId,
      order_id: String(orderNumber),
      currency: currency || 'INR',
      amount: formattedAmount,
      redirect_url: redirectUrl || defaultRedirectUrl,
      cancel_url: cancelUrl || defaultCancelUrl,
      language: 'EN',

      // Billing details
      billing_name: [billing.firstName, billing.lastName].filter(Boolean).join(' ') || billing.name || 'Customer',
      billing_address: billing.addressLine || billing.address || 'Address',
      billing_city: billing.city || 'City',
      billing_state: billing.state || 'State',
      billing_zip: billing.postalCode || billing.pincode || '000000',
      billing_country: billing.country || 'India',
      billing_tel: billing.phone || '',
      billing_email: billing.email || '',

      // Delivery details
      delivery_name: [delivery.firstName, delivery.lastName].filter(Boolean).join(' ') || delivery.name || billing.name || 'Customer',
      delivery_address: delivery.addressLine || delivery.address || billing.addressLine || 'Address',
      delivery_city: delivery.city || billing.city || 'City',
      delivery_state: delivery.state || billing.state || 'State',
      delivery_zip: delivery.postalCode || delivery.pincode || billing.postalCode || '000000',
      delivery_country: delivery.country || billing.country || 'India',
      delivery_tel: delivery.phone || billing.phone || '',

      // Custom parameters
      merchant_param1: customParams.orderId || '',
      merchant_param2: customParams.userId || '',
      merchant_param3: customParams.orderNumber || String(orderNumber),
      merchant_param4: customParams.platform || 'web',
      merchant_param5: customParams.paymentType || 'full',
    };

    const queryString = Object.entries(params)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v ?? ''))}`)
      .join('&');

    const encRequest = await this.encrypt(queryString, workingKey);

    return {
      provider: this.name,
      accessCode,
      encRequest,
      gatewayUrl,
      orderNumber,
      amount: formattedAmount,
      currency,
    };
  }

  async initiatePayment({ order, amount }) {
    const ccData = await this.buildPaymentRequest({
      orderNumber: order.orderNumber,
      amount,
      currency: 'INR',
      billing: {
        firstName: order.shippingAddress?.firstName || order.customer?.firstName,
        lastName: order.shippingAddress?.lastName || order.customer?.lastName,
        email: order.shippingAddress?.email || order.customer?.email,
        phone: order.shippingAddress?.phone || order.customer?.phone,
        addressLine: order.shippingAddress?.addressLine,
        city: order.shippingAddress?.city,
        state: order.shippingAddress?.state,
        postalCode: order.shippingAddress?.postalCode,
        country: order.shippingAddress?.country || 'India',
      },
      delivery: {
        firstName: order.shippingAddress?.firstName,
        lastName: order.shippingAddress?.lastName,
        email: order.shippingAddress?.email,
        phone: order.shippingAddress?.phone,
        addressLine: order.shippingAddress?.addressLine,
        city: order.shippingAddress?.city,
        state: order.shippingAddress?.state,
        postalCode: order.shippingAddress?.postalCode,
        country: order.shippingAddress?.country || 'India',
      },
      customParams: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        userId: order.userId ? order.userId.toString() : '',
      },
    });

    order.payment.provider = this.name;
    order.payment.gatewayOrderId = order.orderNumber;
    order.payment.status = 'processing';
    await order.save();

    return {
      provider: this.name,
      orderId: order._id,
      orderNumber: order.orderNumber,
      amount,
      ...ccData,
    };
  }

  async handleResponse(encResp) {
    if (!encResp) {
      return {
        redirectUrl: `${URL.FRONTEND_URL}/order-failed?error=Missing+CCAvenue+response`,
      };
    }

    const response = await this.decryptAndParse(encResp);
    const orderNumber = response.order_id || response.merchant_param3;
    const trackingId = response.tracking_id;
    const orderStatus = response.order_status; // 'Success', 'Failure', 'Aborted'
    const failureMessage = response.failure_message || response.status_message || 'Payment transaction failed';
    const paymentMode = response.payment_mode;

    const query = [];
    if (orderNumber) query.push({ orderNumber });
    if (response.merchant_param1) query.push({ _id: response.merchant_param1 });

    const order = await Order.findOne({ $or: query });

    if (!order) {
      return {
        redirectUrl: `${URL.FRONTEND_URL}/order-failed?error=Order+not+found&trackingId=${encodeURIComponent(trackingId || '')}`,
        response,
      };
    }

    if (orderStatus === 'Success') {
      await this.markOrderAsPaid(order, {
        transactionId: trackingId,
        paymentMode,
        paymentDetails: response,
        timelineMessage: `Payment successful via CCAvenue (Tracking ID: ${trackingId})`,
      });

      const accessToken = generateOrderAccessToken(order);
      const tokenQuery = accessToken ? `&token=${encodeURIComponent(accessToken)}` : '';

      return {
        status: 'Success',
        order,
        response,
        redirectUrl: `${URL.FRONTEND_URL}/order-success?orderId=${order._id}&orderNumber=${order.orderNumber}&trackingId=${encodeURIComponent(trackingId || '')}${tokenQuery}`,
      };
    } else {
      await this.markOrderAsFailed(order, {
        reason: failureMessage,
        paymentDetails: response,
        timelineMessage: `Payment failed via CCAvenue: ${failureMessage}`,
      });

      return {
        status: orderStatus || 'Failure',
        order,
        response,
        redirectUrl: `${URL.FRONTEND_URL}/order-failed?orderId=${order._id}&orderNumber=${order.orderNumber}&error=${encodeURIComponent(failureMessage)}`,
      };
    }
  }

  async handleWebhook({ encResp }) {
    return await this.handleResponse(encResp);
  }
}

module.exports = new CCAvenueService();
