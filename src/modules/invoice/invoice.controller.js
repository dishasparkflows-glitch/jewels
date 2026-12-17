const invoiceService = require('./invoice.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

class InvoiceController {
  getDefaults = catchAsync(async (_req, res) => {
    const defaults = await invoiceService.getDefaults();
    ApiResponse.success(res, defaults, 'Invoice defaults loaded successfully');
  });

  create = catchAsync(async (req, res) => {
    const invoice = await invoiceService.create(req.body, req.user?._id);
    ApiResponse.created(res, invoice, 'Invoice created successfully');
  });

  getAll = catchAsync(async (req, res) => {
    const { items, pagination, summary } = await invoiceService.getAll(req.query);
    return res.status(200).json({
      success: true,
      message: 'Invoices retrieved successfully',
      data: items,
      pagination,
      summary,
    });
  });

  getOne = catchAsync(async (req, res) => {
    const invoice = await invoiceService.getOne(req.params.id);
    ApiResponse.success(res, invoice, 'Invoice retrieved successfully');
  });

  update = catchAsync(async (req, res) => {
    const invoice = await invoiceService.update(req.params.id, req.body, req.user?._id);
    ApiResponse.success(res, invoice, 'Invoice updated successfully');
  });

  updateStatus = catchAsync(async (req, res) => {
    const invoice = await invoiceService.updateStatus(req.params.id, req.body?.status, req.user?._id);
    ApiResponse.success(res, invoice, 'Invoice status updated successfully');
  });

  downloadPdf = catchAsync(async (req, res) => {
    const { pdfBuffer, filename } = await invoiceService.generatePdf(req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    return res.end(pdfBuffer);
  });

  delete = catchAsync(async (req, res) => {
    const result = await invoiceService.delete(req.params.id, req.user?._id);
    ApiResponse.success(res, null, result.message);
  });

  bulkDelete = catchAsync(async (req, res) => {
    const result = await invoiceService.bulkDelete(req.body?.ids, req.user?._id);
    ApiResponse.success(res, result, result.message);
  });
}

module.exports = new InvoiceController();
