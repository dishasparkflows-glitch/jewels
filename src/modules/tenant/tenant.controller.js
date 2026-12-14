const tenantService = require('./tenant.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

class TenantController {
  // ------------------------------- get available modules ----------------------------
  getModules = catchAsync(async (req, res) => {
    const data = await tenantService.getAvailableModules();
    ApiResponse.success(res, data, 'System modules retrieved successfully');
  });

  // ------------------------------- get tenant module access config ----------------------------
  getAccess = catchAsync(async (req, res) => {
    // Domain-resolved tenant always takes strict precedence; never allow frontend header spoofing on tenant domains
    const tenantId = req.tenant?._id
      ? String(req.tenant._id)
      : (req.user?.role === 'super_admin'
          ? (req.query.tenantId || req.headers['x-tenant-id'] || null)
          : (req.user?.tenantId || null));
    const { name, databaseUrl } = req.tenant ? {} : req.query;
    const access = await tenantService.getAccessConfig({ tenantId, name, databaseUrl });
    ApiResponse.success(res, access, 'Tenant access configuration retrieved');
  });

  // ------------------------------- create tenant ----------------------------
  create = catchAsync(async (req, res) => {
    const item = await tenantService.create(req.body);
    ApiResponse.created(res, item, 'Tenant created successfully');
  });

  // ------------------------------- get all tenants ----------------------------
  getAll = catchAsync(async (req, res) => {
    const { items, pagination } = await tenantService.getAll(req.query);
    ApiResponse.paginated(res, items, pagination, 'Tenants retrieved successfully');
  });

  // ------------------------------- get tenants lookup ----------------------------
  getLookup = catchAsync(async (req, res) => {
    const items = await tenantService.getLookup();
    ApiResponse.success(res, items, 'Tenants lookup retrieved');
  });

  // ------------------------------- get one tenant ----------------------------
  getOne = catchAsync(async (req, res) => {
    const item = await tenantService.getOne(req.params.id);
    ApiResponse.success(res, item, 'Tenant retrieved successfully');
  });

  // ------------------------------- update tenant ----------------------------
  update = catchAsync(async (req, res) => {
    const item = await tenantService.update(req.params.id, req.body);
    ApiResponse.success(res, item, 'Tenant updated successfully');
  });

  // ------------------------------- delete tenant ----------------------------
  delete = catchAsync(async (req, res) => {
    const result = await tenantService.delete(req.params.id);
    ApiResponse.success(res, null, result.message);
  });

  // ------------------------------- bulk delete tenants ----------------------------
  bulkDelete = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await tenantService.bulkDelete(ids);
    ApiResponse.success(res, result, result.message);
  });

  // ------------------------------- get seed preview for tenant ----------------------------
  getSeedPreview = catchAsync(async (req, res) => {
    const result = await tenantService.getSeedPreview(req.params.id);
    ApiResponse.success(res, result, 'Seed preview loaded successfully');
  });

  // ------------------------------- seed tenant categories & master data ----------------------------
  seedData = catchAsync(async (req, res) => {
    const result = await tenantService.seedReferenceData(req.params.id, req.body?.collections);
    ApiResponse.success(res, result, 'Categories and master tables seeded successfully');
  });
}

module.exports = new TenantController();
