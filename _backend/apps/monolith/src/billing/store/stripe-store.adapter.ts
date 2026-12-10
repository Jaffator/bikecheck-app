import { Injectable } from '@nestjs/common';
import { StoreAdapter } from './store-adapter';

// Empty until the Stripe branch (#356): only the state in BikeCheck changes.
@Injectable()
export class StripeStoreAdapter implements StoreAdapter {
  async cancel(): Promise<void> {}

  async resume(): Promise<void> {}
}
