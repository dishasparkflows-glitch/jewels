const mongoose = require('mongoose');
const Order = require('../order/order.model');
const Return = require('../return/return.model');
const ApiError = require('../../utils/ApiError');
const { checkOrderAccess } = require('../order/order.utils');
const { getProvider, getAllProviders } = require('./providers');
const { getTenantLogisticsConfig } = require('../../utils/tenantCredentials');

class LogisticsService {
  // ------------------------------- get provider ----------------------------
  getProvider(name = null) {
    return getProvider(name);
  }

  // ------------------------------- resolve active tenant provider ----------------------------
  async resolveProvider(name = null) {
    if (name) {
      return getProvider(name);
    }
    const { activeProvider } = await getTenantLogisticsConfig();
    return getProvider(activeProvider);
  }

  // ------------------------------- get public config ----------------------------
  async getPublicConfig() {
    const active = await this.resolveProvider();
    const [isConfigured, availableProviders] = await Promise.all([
      active.isConfigured(),
      Promise.all(getAllProviders().map((p) => p.getPublicConfig())),
    ]);
    return {
      activeProvider: active.name,
      displayName: active.displayName,
      isConfigured,
      availableProviders,
    };
  }

  // ------------------------------- check serviceability ----------------------------
  async checkServiceability(params, providerName = null) {
    const provider = await this.resolveProvider(providerName);
    return provider.checkServiceability(params);
  }

  // ------------------------------- get courier rates for order ----------------------------
  async getCourierRatesForOrder(orderId, providerName = null) {
    const order = await Order.findById(orderId).lean();
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.getCourierRatesForOrder(order);
  }

  // ------------------------------- create shipment for order ----------------------------
  async createShipmentForOrder(orderId, options = {}, providerName = null) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.createShipmentForOrder(order, options);
  }

  // ------------------------------- assign AWB to order ----------------------------
  async assignAwbToOrder(orderId, options = {}, providerName = null) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.assignAwbToOrder(order, options);
  }

  // ------------------------------- generate shipping label ----------------------------
  async generateShippingLabel(orderId, providerName = null) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.generateShippingLabel(order);
  }

  // ------------------------------- generate manifest ----------------------------
  async generateManifest(orderId, providerName = null) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.generateManifest(order);
  }

  // ------------------------------- track shipment by AWB ----------------------------
  async trackShipmentByAwb(awbCode, providerName = null) {
    const provider = await this.resolveProvider(providerName);
    return provider.trackShipmentByAwb(awbCode);
  }

  // ------------------------------- track shipment by order ID ----------------------------
  async trackShipmentByOrderId(orderId, providerName = null, user = null, accessToken = null) {
    if (!mongoose.isValidObjectId(orderId)) {
      throw new ApiError(400, 'Invalid order ID');
    }
    const order = await Order.findOne({ _id: orderId, 'meta.deletedAt': null }).lean();
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    checkOrderAccess(order, user, accessToken);
    const provider = await this.resolveProvider(providerName);
    return provider.trackShipmentByOrderId(order);
  }

  // ------------------------------- cancel shipment ----------------------------
  async cancelShipment(orderId, providerName = null) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new ApiError(404, 'Order not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.cancelShipment(order);
  }

  // ------------------------------- create return shipment ----------------------------
  async createReturnShipment(returnId, options = {}, providerName = null) {
    const returnDoc = await Return.findById(returnId);
    if (!returnDoc) {
      throw new ApiError(404, 'Return record not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.createReturnShipment(returnDoc, options);
  }

  // ------------------------------- track return shipment ----------------------------
  async trackReturnShipment(returnId, providerName = null) {
    const returnDoc = await Return.findById(returnId).lean();
    if (!returnDoc) {
      throw new ApiError(404, 'Return record not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.trackReturnShipment(returnDoc);
  }

  // ------------------------------- generate return label ----------------------------
  async generateReturnLabel(returnId, providerName = null) {
    const returnDoc = await Return.findById(returnId);
    if (!returnDoc) {
      throw new ApiError(404, 'Return record not found');
    }
    const provider = await this.resolveProvider(providerName);
    return provider.generateReturnLabel(returnDoc);
  }
}

module.exports = new LogisticsService();
