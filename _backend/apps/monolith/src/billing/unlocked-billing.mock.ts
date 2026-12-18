import { ownedBikesWhere } from '../bike/owned-bike.where';

// For unit tests: a Pro account whose bikes are all unlocked.
export function unlockedBilling(): Record<string, jest.Mock> {
  return {
    lockedBikeIds: jest.fn().mockResolvedValue([]),
    countedBikesWhere: jest.fn((userId: number) => Promise.resolve(ownedBikesWhere(userId))),
    refuseLockedBike: jest.fn(),
    lockedGear: jest.fn().mockResolvedValue(new Map()),
    countAiQuestion: jest.fn(),
    isPro: jest.fn().mockResolvedValue(true),
  };
}
