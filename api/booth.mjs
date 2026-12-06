import { serveBooth } from '../shared/booth.mjs';
import { vercelBucket } from '../shared/vercel-bucket.mjs';

export default {
  fetch(request) {
    return serveBooth(request, vercelBucket());
  }
};
