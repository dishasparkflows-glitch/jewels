const userService = require('./user.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

// ------------------------------- get all users ----------------------------
const getAll = catchAsync(async (req, res) => {
  const { users, pagination } = await userService.getAll(req.query);
  return ApiResponse.paginated(res, users, pagination, 'Users fetched successfully');
});

// ------------------------------- get one user ----------------------------
const getById = catchAsync(async (req, res) => {
  const user = await userService.getById(req.params.id);
  return ApiResponse.success(res, user, 'User fetched successfully');
});

// ------------------------------- create user ----------------------------
const create = catchAsync(async (req, res) => {
  const user = await userService.create({ ...req.body, createdBy: req.user._id });
  return ApiResponse.created(res, null, 'User created successfully');
});

// ------------------------------- update user ----------------------------
const update = catchAsync(async (req, res) => {
  const user = await userService.update(req.params.id, req.body);
  return ApiResponse.success(res, null, 'User updated successfully');
});

// ------------------------------- bulk delete users ----------------------------
const bulkDelete = catchAsync(async (req, res) => {
  const ids = req.body?.ids || [];
  const result = await userService.bulkDelete(ids);
  return ApiResponse.success(res, result, result.message);
});

// ------------------------------- delete user ----------------------------
const remove = catchAsync(async (req, res) => {
  await userService.delete(req.params.id);
  return ApiResponse.success(res, null, 'User deleted successfully');
});

// ------------------------------- toggle user status ----------------------------
const toggleStatus = catchAsync(async (req, res) => {
  const user = await userService.toggleStatus(req.params.id);
  return ApiResponse.success(res, null, `User ${user.isActive ? 'activated' : 'deactivated'} successfully`);
});

// ------------------------------- get current user ----------------------------
const getMe = catchAsync(async (req, res) => {
  const user = await userService.getById(req.user._id);
  return ApiResponse.success(res, user, 'Profile fetched successfully');
});

// ------------------------------- update current user profile ----------------------------
const SELF_PROFILE_FIELDS = ['firstName', 'lastName', 'phone', 'countryCode', 'bio', 'location', 'themeColor'];

const BLOCKED_SELF_UPDATE_FIELDS = [
  'role',
  'isActive',
  'password',
  'createdBy',
  'tenantId',
  'statistics',
  'auth',
  'meta',
];

const updateMe = catchAsync(async (req, res) => {
  const allowedData = { ...(req.body || {}) };
  BLOCKED_SELF_UPDATE_FIELDS.forEach((field) => delete allowedData[field]);

  const profilePatch =
    allowedData.profile && typeof allowedData.profile === 'object' ? { ...allowedData.profile } : {};
  delete profilePatch.isPhoneVerified;

  for (const field of SELF_PROFILE_FIELDS) {
    if (allowedData[field] !== undefined) {
      if (profilePatch[field] === undefined) {
        profilePatch[field] = allowedData[field];
      }
      delete allowedData[field];
    }
  }

  if (Object.keys(profilePatch).length > 0) {
    allowedData.profile = profilePatch;
  }

  const user = await userService.update(req.user._id, allowedData);
  return ApiResponse.success(res, user, 'Profile updated successfully');
});

module.exports = {
  getAll,
  getById,
  create,
  update,
  bulkDelete,
  remove,
  toggleStatus,
  getMe,
  updateMe,
};
