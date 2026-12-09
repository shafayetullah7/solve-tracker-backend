import { describe, expect, it } from 'vitest';
import { learningImageBlockPayloadSchema } from '../../blocks/learning-image-block-payload.js';
import { normalizeBlockPayload } from '../../blocks/learning-block-payload.js';
import { learningBlockType } from '../../../../database/schema/learning/learning-block-type.enum.js';
import { replaceNodeContentSchema } from '../../schemas/learning-blocks.schema.js';
import { portableGuideSchema } from '../../schemas/learning-portable.schema.js';

const mediaId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const valid = { mediaId, altText: 'Diagram of a microcontroller', caption: 'Board layout' };

describe('learning image content contract', () => {
  it('accepts only owned media IDs with meaningful alt text', () => {
    expect(learningImageBlockPayloadSchema.parse(valid)).toEqual(valid);
    expect(normalizeBlockPayload(learningBlockType.Image, valid)).toEqual(valid);
    for (const invalid of [
      { ...valid, mediaId: '../private.jpg' },
      { ...valid, mediaId: 'https://example.com/image.png' },
      { ...valid, altText: '  ' },
      { ...valid, altText: 'x'.repeat(501) },
      { ...valid, caption: 'x'.repeat(501) },
      { ...valid, url: 'https://example.com/image.png' },
      { ...valid, storageKey: 'private/path' },
    ]) expect(learningImageBlockPayloadSchema.safeParse(invalid).success).toBe(false);
  });

  it('allows an image block in the authored lesson request contract', () => {
    const request = {
      expectedContentRevision: '1',
      operationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      blocks: [{ type: 'image', payload: valid }],
    };
    expect(replaceNodeContentSchema.safeParse(request).success).toBe(true);
  });

  it('rejects media references in portable v1 instead of exporting dangling references', () => {
    const portable = {
      schemaVersion: 1, title: 'Board lessons',
      nodes: [{
        localKey: 'root', parentLocalKey: null, title: 'Board',
        required: true, completionMode: 'manual',
        blocks: [{ type: 'image', payload: valid }],
      }],
    };
    expect(portableGuideSchema.safeParse(portable).success).toBe(false);
  });
});
