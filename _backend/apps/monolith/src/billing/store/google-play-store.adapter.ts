import { Injectable } from '@nestjs/common';
import { StoreAdapter } from './store-adapter';

// Empty until the RevenueCat branch (#356): only the state in BikeCheck changes.
@Injectable()
export class GooglePlayStoreAdapter implements StoreAdapter {
  async cancel(): Promise<void> {}

  async resume(): Promise<void> {}
}
