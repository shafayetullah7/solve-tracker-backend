import { z } from 'zod';

/**
 * Author-controlled external hyperlinks are rendered by the frontend.
 * They must be navigation URLs, never executable/data schemes or
 * URLs with embedded credentials. This function does not fetch URLs.
 */
export function isSafeLearningLinkUrl(value: string): boolean {
  if (value !== value.trim() || /[\\\u0000-\u0020\u007f]/.test(value))
    return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.hostname) &&
      !parsed.username && !parsed.password &&
      // Require an explicit HTTP(S) authority; URL parsers repair some forms.
      /^https?:\/\//i.test(value);
  } catch {
    return false;
  }
}

export const learningExternalLinkUrlSchema = z.string().max(2048)
  .refine(isSafeLearningLinkUrl, 'Link must be a valid HTTP(S) URL without credentials or control characters.');
