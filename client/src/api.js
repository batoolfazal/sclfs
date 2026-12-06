// All calls to the API go through here. Throws { message, fields } so forms can show errors next to fields (FR-12).
const BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const KEY = 'sclfs_token';

export const getToken = () => localStorage.getItem(KEY);
export const setToken = (t) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(BASE + '/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw { message: 'Cannot reach the server. The free server may be waking up, try again in a minute.' };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && getToken()) { setToken(null); window.location.href = '/login'; }
    throw { message: data.error || 'Request failed', fields: data.fields || {}, status: res.status };
  }
  return data;
}

// FR-20: upload straight to Cloudinary using a signature from the API.
export async function uploadImage(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw { message: 'Only JPG, PNG or WebP images are allowed' };
  if (file.size > 5 * 1024 * 1024) throw { message: 'Each image must be 5 MB or smaller' };
  const s = await api('/uploads/sign', { method: 'POST' });
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', s.apiKey);
  form.append('timestamp', s.timestamp);
  form.append('signature', s.signature);
  form.append('folder', s.folder);
  form.append('allowed_formats', s.allowed_formats);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${s.cloudName}/image/upload`, { method: 'POST', body: form });
  const d = await res.json();
  if (!res.ok) throw { message: d.error?.message || 'Image upload failed' };
  return { url: d.secure_url, publicId: d.public_id };
}
