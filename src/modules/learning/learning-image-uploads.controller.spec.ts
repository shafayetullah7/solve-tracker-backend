import { describe, expect, it, vi } from 'vitest';
import { LearningImageUploadsController } from './learning-image-uploads.controller.js';
import type { LearningImageIngestionService } from './learning-image-ingestion.service.js';
import type { AuthenticatedRequest } from '../auth/access.guard.js';

const guideId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('learning image upload controller', () => {
  const file = {
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    size: 4,
    mimetype: 'image/png',
  } as Express.Multer.File;
  const req = { auth: { user: { id: userId } } } as AuthenticatedRequest;

  it('forwards only authenticated owner, guide, bytes, MIME and alt text', async () => {
    const ingestOwned = vi.fn().mockResolvedValue({ assetId: 'asset' });
    const controller = new LearningImageUploadsController({ ingestOwned } as unknown as LearningImageIngestionService);
    await expect(controller.upload(req, guideId, file, '  Circuit diagram  ', requestId))
      .resolves.toEqual({ assetId: 'asset' });
    expect(ingestOwned).toHaveBeenCalledWith(
      userId, guideId, file.buffer, 'image/png', '  Circuit diagram  ', requestId,
    );
  });

  it('rejects missing file, missing alt text and invalid guide before ingestion', async () => {
    const ingestOwned = vi.fn();
    const controller = new LearningImageUploadsController({ ingestOwned } as unknown as LearningImageIngestionService);
    await expect(controller.upload(req, guideId, undefined, 'Diagram', requestId)).rejects.toThrow();
    await expect(controller.upload(req, guideId, file, undefined, requestId)).rejects.toThrow();
    await expect(controller.upload(req, 'not-a-uuid', file, 'Diagram', requestId)).rejects.toThrow();
    await expect(controller.upload(req, guideId, file, 'Diagram', undefined)).rejects.toThrow();
    await expect(controller.upload(req, guideId, file, 'Diagram', 'bad')).rejects.toThrow();
    expect(ingestOwned).not.toHaveBeenCalled();
  });
});
