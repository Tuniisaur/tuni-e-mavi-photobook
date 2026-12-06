import { BlobNotFoundError, get, head, list, put } from '@vercel/blob';

const prefix = 'photobook/';
const pathname = key => prefix + (key.endsWith('.jpg') ? key : key + '.json');
const bucket = {
  async head(key) {
    try { return await head(pathname(key)); }
    catch (error) {
      if (error instanceof BlobNotFoundError) return null;
      throw error;
    }
  },
  async get(key) {
    const blob = await get(pathname(key), { access: 'private', useCache: false });
    return blob?.stream ? new Response(blob.stream) : null;
  },
  async put(key, value, options) {
    try {
      return await put(pathname(key), value, {
        access: 'private', contentType: options?.contentType || 'application/json',
        addRandomSuffix: false, allowOverwrite: false
      });
    } catch (error) {
      if (options?.onlyIf && await this.head(key)) return null;
      throw error;
    }
  },
  async list(keyPrefix, cursor) {
    const page = await list({ prefix: prefix + keyPrefix, cursor, limit: 12 });
    return {
      keys: page.blobs.map(blob => blob.pathname.slice(prefix.length, -'.json'.length)),
      cursor: page.hasMore ? page.cursor : null
    };
  }
};

export function vercelBucket() {
  return process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN ? bucket : null;
}
