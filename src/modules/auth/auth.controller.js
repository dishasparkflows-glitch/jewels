const authService = require('./auth.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

// ------------------------------- check email & phone availability ----------------------------
const checkAvailability = catchAsync(async (req, res) => {
  const { email, phone } = req.body;
  const result = await authService.checkAvailability({ email, phone });
  return ApiResponse.success(res, result, 'Available');
});

// ------------------------------- register user ----------------------------
const register = catchAsync(async (req, res) => {
  const { user, token } = await authService.register(req.body);
  return ApiResponse.created(res, { user, token }, 'Registration successful');
});

// ------------------------------- login user ----------------------------
const login = catchAsync(async (req, res) => {
  const { email, identifier, password, countryCode, phone } = req.body;
  const { user, token } = await authService.login(identifier || phone || email, password, countryCode);
  return ApiResponse.success(res, { user, token }, 'Login successful');
});

// ------------------------------- Google sign-in ----------------------------
const getGoogleConfig = catchAsync(async (_req, res) => {
  const config = await authService.getGooglePublicConfig();
  return ApiResponse.success(res, config, 'Google OAuth config retrieved');
});

const googleLogin = catchAsync(async (req, res) => {
  const { credential } = req.body;
  const result = await authService.googleLogin(credential);
  return ApiResponse.success(res, result, 'Google sign-in successful');
});

// ------------------------------- password reset ----------------------------
const requestPasswordReset = catchAsync(async (req, res) => {
  const result = await authService.requestPasswordReset(req.body.email, {
    portal: req.body.portal,
    origin: req.headers.origin || req.headers.referer,
  });
  return ApiResponse.success(res, result, result.message);
});

const resetPassword = catchAsync(async (req, res) => {
  await authService.resetPassword(req.body.token, req.body.newPassword);
  return ApiResponse.success(res, null, 'Password reset successfully');
});

// ------------------------------- change password ----------------------------
const changePassword = catchAsync(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  await authService.changePassword(req.user._id, currentPassword, newPassword);
  return ApiResponse.success(res, null, 'Password changed successfully');
});

// ------------------------------- get current auth user ----------------------------
const getMe = catchAsync(async (req, res) => {
  const userObj = req.user?.toObject ? req.user.toObject() : { ...req.user };
  await authService.attachTenantAccess(userObj);
  return ApiResponse.success(res, userObj, 'User fetched successfully');
});

module.exports = {
  checkAvailability,
  register,
  login,
  getGoogleConfig,
  googleLogin,
  requestPasswordReset,
  resetPassword,
  changePassword,
  getMe,
};
