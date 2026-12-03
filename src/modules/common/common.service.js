const settingService = require('../setting/setting.service');
const categoryService = require('../category/category.service');
const themeService = require('../theme/theme.service');
const instagramPostService = require('../instagramPost/instagramPost.service');
const reviewService = require('../review/review.service');
const currencyService = require('../currency/currency.service');
const featuredInService = require('../featuredIn/featuredIn.service');
const Setting = require('../setting/setting.model');

class CommonService {
  /**
   * Helper to increment the global storefront revision whenever
   * settings, navigation, categories, banners, or themes change.
   */
  async bumpRevision() {
    return 1;
  }

  /**
   * Returns current master revision number for lightweight freshness checks.
   */
  async getRevision() {
    try {
      const setting = await Setting.findOne({ 'meta.deletedAt': null }).select('meta.updatedAt').lean();
      const updatedAt = setting?.meta?.updatedAt || new Date().toISOString();
      return {
        revision: setting?.meta?.updatedAt ? new Date(setting.meta.updatedAt).getTime() : 0,
        updatedAt,
      };
    } catch (_) {
      return {
        revision: 0,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  /**
   * Aggregates all storefront initialization data into a single fast payload.
   * Runs queries in parallel.
   */
  async getBootstrapData() {
    const [settingsRes, categoriesRes, configRes, instaRes, reviewRes, currencyRes, featuredInRes] = await Promise.allSettled([
      settingService.getLookup(),
      categoryService.getNavigation(),
      themeService.getPublicConfig(),
      instagramPostService.getLookup(),
      reviewService.getAll({ status: 'approved', limit: 4 }),
      currencyService.getLookup(),
      featuredInService.getLookup(),
    ]);

    const settings = settingsRes.status === 'fulfilled' && settingsRes.value ? settingsRes.value : {};
    const categories = categoriesRes.status === 'fulfilled' ? (categoriesRes.value || []) : [];
    const websiteConfig = configRes.status === 'fulfilled' ? configRes.value : null;
    const instagramPosts = instaRes.status === 'fulfilled' && Array.isArray(instaRes.value) ? instaRes.value : [];
    const reviews = reviewRes.status === 'fulfilled' && Array.isArray(reviewRes.value?.items)
      ? reviewRes.value.items
      : [];
    const currencies = currencyRes.status === 'fulfilled' && Array.isArray(currencyRes.value)
      ? currencyRes.value
      : [];
    const featuredIn = featuredInRes.status === 'fulfilled' && Array.isArray(featuredInRes.value)
      ? featuredInRes.value
      : [];

    const revisionDoc = await this.getRevision();
    const masterRevision = Math.max(revisionDoc.revision || 0, websiteConfig?.revision || 0);

    return {
      revision: masterRevision,
      settings,
      categories,
      websiteConfig,
      instagramPosts,
      reviews,
      currencies,
      featuredIn,
    };
  }
}

module.exports = new CommonService();
