import { Injectable } from '@nestjs/common';
import { ClientWindowLimiter } from '../../../common/rate-limits/client-window-limiter.js';
import { RATE_LIMIT_PUBLIC_READ_PER_MIN } from '../discover.config.js';

@Injectable()
export class DiscoverPublicReadLimiter extends ClientWindowLimiter {
  constructor() {
    super('public_read', RATE_LIMIT_PUBLIC_READ_PER_MIN);
  }
}
