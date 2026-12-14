const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { publicUrl, extractKey } = require('./media');
const { generateR2ObjectKey } = require('./r2UploadHelper');
const { getTenantR2Config } = require('./tenantCredentials');

class CloudflareR2Service {
  constructor() {
    this.clientCache = new Map();
  }

  _getOrCreateClient({ endpoint, accessKeyId, secretAccessKey }) {
    const cacheKey = `${endpoint}::${accessKeyId}::${secretAccessKey}`;
    if (this.clientCache.has(cacheKey)) {
      return this.clientCache.get(cacheKey);
    }
    const client = new S3Client({
      region: 'auto',
      endpoint,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
    this.clientCache.set(cacheKey, client);
    return client;
  }

  async getTenantContext() {
    const cfg = await getTenantR2Config();
    if (!cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucketName || !cfg.endpoint) {
      throw new Error('Cloudflare R2 credentials are not configured for this tenant.');
    }
    return {
      ...cfg,
      client: this._getOrCreateClient({
        endpoint: cfg.endpoint,
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      }),
    };
  }

  // ------------------------------- generate presigned put url ----------------------------
  async getPresignedPutUrl({ module: rawModule, folder, contentType, filename, productId, subfolder, expiresIn = 3600 }) {
    const { client, bucketName, publicDomain } = await this.getTenantContext();
    const { key, contentType: validatedContentType } = generateR2ObjectKey({
      module: rawModule || folder,
      contentType,
      filename,
      productId,
      subfolder,
    });

    const fileUrl = publicUrl(key, publicDomain);
    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: validatedContentType,
    });

    const uploadUrl = await getSignedUrl(client, command, { expiresIn });

    return {
      uploadUrl,
      key,
      url: fileUrl,
      contentType: validatedContentType,
    };
  }

  // ------------------------------- upload buffer directly to R2 ----------------------------
  async uploadBuffer(buffer, filename, folder = 'OrnateProducts', contentType = 'image/jpeg') {
    const { client, bucketName, publicDomain } = await this.getTenantContext();
    const cleanFilename = (filename || 'asset.jpg').replace(/[^a-zA-Z0-9.-]/g, '_');
    const key = `${folder}/${Date.now()}-${cleanFilename}`;

    const fileUrl = publicUrl(key, publicDomain);
    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    });

    await client.send(command);

    return {
      url: fileUrl,
      key,
    };
  }

  // ------------------------------- delete file from R2 ----------------------------
  async deleteFile(key) {
    if (!key) return;
    const { client, bucketName, publicDomain } = await this.getTenantContext();
    const cleanKey = this.extractKey(key, { bucketName, publicDomain });
    if (!cleanKey) return;

    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: bucketName,
          Key: cleanKey,
        })
      );
      console.log(`[Cloudflare R2] Successfully deleted object "${cleanKey}" from bucket "${bucketName}"`);
    } catch (err) {
      console.error(`[Cloudflare R2] Failed to delete object "${cleanKey}" from bucket "${bucketName}":`, err.message);
      throw err;
    }
  }

  // ------------------------------- extract clean R2 key from string or URL ----------------------------
  extractKey(input, options = {}) {
    return extractKey(input, { bucketName: options.bucketName, publicDomain: options.publicDomain });
  }

  // ------------------------------- get file metadata & size from R2 ----------------------------
  async getFileMetadata(keyOrUrl) {
    const { client, bucketName, publicDomain } = await this.getTenantContext();
    const key = this.extractKey(keyOrUrl, { bucketName, publicDomain });
    if (!key) return null;

    try {
      const data = await client.send(
        new HeadObjectCommand({
          Bucket: bucketName,
          Key: key,
        })
      );

      const size = Number(data.ContentLength) || 0;
      const isKb = size < 1024 * 1024;
      const formattedSize = size >= 1024 * 1024
        ? `${(size / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.round(size / 1024)} KB`;

      return {
        key,
        fileSize: size,
        size: formattedSize,
        unit: isKb ? 'KB' : 'MB',
        isKB: isKb,
        allowCompression: !isKb, // If file is in KB, compression is NOT allowed
        contentType: data.ContentType || '',
        lastModified: data.LastModified || null,
      };
    } catch (err) {
      return null;
    }
  }

  // ------------------------------- get file size in bytes ----------------------------
  async getFileSize(keyOrUrl) {
    const meta = await this.getFileMetadata(keyOrUrl);
    return meta ? meta.fileSize : null;
  }

  async getFile(key) {
    const { client, bucketName } = await this.getTenantContext();
    return client.send(new GetObjectCommand({ Bucket: bucketName, Key: key }));
  }
}

const cloudflareR2Service = new CloudflareR2Service();

module.exports = cloudflareR2Service;
module.exports.CloudflareR2Service = CloudflareR2Service;
