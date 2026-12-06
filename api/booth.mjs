import { BlobNotFoundError, get, head, put } from '@vercel/blob';
import { serveBooth } from '../shared/booth.mjs';

const pathname = key => 'photobook/' + key + '.json';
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
        access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false
      });
    } catch (error) {
      if (options?.onlyIf && await this.head(key)) return null;
      throw error;
    }
  }
};

export default {
  fetch(request) {
    const configured = process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN;
    return serveBooth(request, configured ? bucket : null);
  }
};
