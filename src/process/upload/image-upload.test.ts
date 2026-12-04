import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('../../supabase-client', () => ({
  supabase: { functions: { invoke } },
  supabaseInvokeHeaders: async () => ({}),
}));
vi.mock('@requests/request-manager', () => ({ makeRequest: vi.fn() }));

import { uploadImageStrict } from './image-upload';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = () => new File([PNG], 'a.png', { type: 'image/png' });

describe('uploadImageStrict', () => {
  beforeEach(() => invoke.mockReset());

  it('posts base64 data without a data: prefix and returns the URL', async () => {
    invoke.mockResolvedValue({
      data: { status: 'success', data: { url: 'https://amba.example/storage/v1/object/public/portraits/u/a.png' } },
      error: null,
    });
    await expect(uploadImageStrict(png(), 'portraits')).resolves.toBe(
      'https://amba.example/storage/v1/object/public/portraits/u/a.png',
    );
    expect(invoke).toHaveBeenCalledWith('upload-public-file', {
      body: { data: btoa(String.fromCharCode(...PNG)), category: 'portraits', type: 'png' },
      headers: {},
    });
  });

  // supabase-js reports a non-2xx edge response as a generic error and keeps the body on error.context.
  it('shows the edge function’s own refusal, not an empty URL', async () => {
    invoke.mockResolvedValue({
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: new Response(JSON.stringify({ status: 'error', message: 'User does not have access to this feature' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
      },
    });
    await expect(uploadImageStrict(png(), 'portraits')).rejects.toThrow(
      'upload-public-file: User does not have access to this feature',
    );
  });

  it('shows the message of a 200 error envelope', async () => {
    invoke.mockResolvedValue({ data: { status: 'error', message: 'File size too large' }, error: null });
    await expect(uploadImageStrict(png(), 'backgrounds')).rejects.toThrow('upload-public-file: File size too large');
  });

  it('says so when a success response carries no URL', async () => {
    invoke.mockResolvedValue({ data: { status: 'success', data: {} }, error: null });
    await expect(uploadImageStrict(png(), 'backgrounds')).rejects.toThrow(/returned no URL/);
    invoke.mockResolvedValue({ data: { status: 'success', data: null }, error: null });
    await expect(uploadImageStrict(png(), 'backgrounds')).rejects.toThrow(/returned no URL/);
  });
});
