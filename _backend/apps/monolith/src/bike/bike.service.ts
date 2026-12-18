import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { CreateBikeDto, CreateBikeWithComponentsDto } from './dto/create-bike.dto';
import { UpdateBikeDto } from './dto/update-bike.dto';
import {
  ResponseBikeDto,
  NewBikeFormDataDto,
  ResponseListedBikeDto,
  ResponsePhotoToneDto,
  ResponseRiddenBikeDto,
} from './dto/response-bike.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { ownedBikeWhere, OwnedBikeOptions } from './owned-bike.where';
import { colorIndexes } from './color-index';
import { StorageService } from '../storage/storage.service';
import { BillingService } from '../billing/billing.service';
import { downloadPublicImage } from './safe-image-download';
import { readPhotoTone, type PhotoTone } from './photo-tone';
import 'dotenv/config';
import { Prisma, bikes } from '@prisma/client';
import { buffer } from 'stream/consumers';

@Injectable()
export class BikeService {
  // By address: a new photo is a new file, so what was read once holds until the restart.
  private readonly photoToneByUrl = new Map<string, PhotoTone>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly billingService: BillingService,
    @InjectPinoLogger(BikeService.name) private readonly logger: PinoLogger,
  ) {}

  // bike.service.ts
  async getFormOptions(): Promise<NewBikeFormDataDto> {
    const [types, brands, models] = await Promise.all([
      this.prisma.bike_types.findMany({
        select: { type: true },
      }),
      this.prisma.bike_brands.findMany({
        select: { bike_brand: true, id: true },
      }),
      this.prisma.bike_models.findMany({
        select: { model_name: true, brand_id: true },
      }),
    ]);

    return {
      bikeTypes: types.map((t) => t.type).filter((type): type is string => type !== null),
      bikeBrands: brands,
      bikeModels: models,
    };
  }

  async createBikeWithComponents(
    userId: number,
    createBikeData: CreateBikeWithComponentsDto,
    image?: Express.Multer.File,
  ): Promise<ResponseBikeDto> {
    await this.billingService.requireBikePlace(userId);

    let imageUrl = createBikeData.bike.image_url;
    console.log('Image URL BEFORE:', imageUrl);
    if (image) {
      // Photo uploaded from the device
      imageUrl = await this.storeFile(image);
    } else if (imageUrl && !imageUrl.includes(process.env.CLOUDFLARE_PUBLIC_URL!)) {
      // Photo provided as an external URL (not already stored in our cloud)
      imageUrl = await this.storeFileFromUrl(imageUrl);
      console.log('Image URL after storing from external URL:', imageUrl);
    }
    // The client sends the type by name, so it is resolved to a row here - both
    // the bike and its default intervals are keyed off it.
    const { bike_type: bikeTypeName, ...bikeFields } = createBikeData.bike;
    const bikeType = bikeTypeName ? await this.prisma.bike_types.findUnique({ where: { type: bikeTypeName } }) : null;

    if (bikeTypeName && !bikeType) {
      throw new NotFoundException(`Bike type "${bikeTypeName}" not found`);
    }

    // Ownership comes from the authenticated user, never from the request body.
    // Fork Basic Service, Fork Full Service, Shock Basic Service, Shock Full Service
    const bikeToSave: Prisma.bikesUncheckedCreateInput = {
      ...bikeFields,
      user_id: userId,
      image_url: imageUrl,
      bike_type_id: bikeType?.id,
    };
    return await this.prisma.$transaction(async (db) => {
      await this.billingService.holdBikePlace(db, userId);

      // 1.create a new Bike
      const bike = await db.bikes.create({ data: { ...bikeToSave } });

      // 2.create mounted components for the bike
      const validComponents = createBikeData.components.filter((c) => c.component_type_id !== undefined);
      const componentData = validComponents.map((data) => ({
        ...data,
        bike_id: bike.id,
        component_type_id: data.component_type_id,
        // A part joins the bike the day it is added, unless the caller dates it itself.
        mounted_at: data.mounted_at ?? new Date(),
      }));
      await db.components_mounted.createMany({ data: componentData });

      // 3. copy default intervals based on bike type for newly created bike
      const eventFilter: Prisma.events_actionWhereInput = {};
      if (!bike.has_front_suspension) eventFilter.req_front_suspension = false;
      if (!bike.has_rear_suspension) eventFilter.req_rear_suspension = false;
      // The intervals are seeded per bike type, so a bike without one has nothing
      // to copy - it is still created, and the intervals follow once its type is
      // known.
      if (bikeType?.type) {
        const defaultIntervals = await db.default_service_intervals.findMany({
          where: {
            category: { has: bikeType.type },
            events_action: eventFilter,
          },
        });

        await db.bike_service_interval.createMany({
          data: defaultIntervals.map((interval) => ({
            bike_id: bike.id,
            event_actions_id: interval.event_actions_id,
            service_interval_km: interval.service_interval_km,
            service_interval_min: interval.service_interval_min,
            health_index_interval: interval.health_index_interval,
          })),
        });
      } else {
        this.logger.warn(`Bike ${bike.id} created without a bike type - no default service intervals copied`);
      }

      return toBikeDto(bike);
    });
  }

  // Archived bikes stay in the table so their rides and service history survive,
  // which means every read has to exclude them or they come back to the garage.
  async findAll(): Promise<ResponseBikeDto[]> {
    const bikes = await this.prisma.bikes.findMany({ where: { is_deleted: { not: true } }, include: bikeInclude });
    return bikes.map(toBikeDto);
  }

  // A bike without a photo, or with one that could not be read, is left out.
  async photoTones(userId: number): Promise<ResponsePhotoToneDto[]> {
    const bikes = await this.prisma.bikes.findMany({
      where: { user_id: userId, is_deleted: { not: true }, image_url: { not: null } },
      select: { id: true, image_url: true },
    });
    const tones = await Promise.all(
      bikes.map(async ({ id, image_url }) => ({ bike_id: id, tone: await this.photoTone(image_url) })),
    );
    return tones.filter((read): read is ResponsePhotoToneDto => read.tone !== null);
  }

  private async photoTone(url: string | null): Promise<PhotoTone | null> {
    if (!url) return null;
    const known = this.photoToneByUrl.get(url);
    if (known) return known;

    try {
      const { body } = await this.storageService.downloadFileR2CloudFare(this.storageService.storageKeyFromUrl(url));
      const tone = await readPhotoTone(await buffer(body));
      this.photoToneByUrl.set(url, tone);
      return tone;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn({ custom: true }, `Bike photo could not be read: ${message}`);
      return null;
    }
  }

  // The garage, or the archive behind the Settings row - one list, one DTO, told apart
  // by the flag alone.
  async findByUser(userId: number, archived = false): Promise<ResponseListedBikeDto[]> {
    const [bikes, colors] = await Promise.all([
      this.prisma.bikes.findMany({
        where: { user_id: userId, is_deleted: archived ? true : { not: true } },
        include: bikeInclude,
      }),
      colorIndexes(this.prisma, userId),
    ]);
    const rides = await this.rideSums(bikes.map(({ id }) => id));

    return bikes.map((bike) => ({
      ...toBikeDto(bike),
      color_index: colors.get(bike.id) ?? 0,
      ...(rides.get(bike.id) ?? NO_RIDES),
    }));
  }

  // From the rides, not the bike's totals: those hold only what the owner typed, and ride sync never adds to them.
  private async rideSums(bikeIds: number[]): Promise<Map<number, RideSums>> {
    if (bikeIds.length === 0) return new Map();

    const groups = await this.prisma.rides.groupBy({
      by: ['bike_id'],
      where: { bike_id: { in: bikeIds }, is_deleted: { not: true } },
      _count: { _all: true },
      _sum: { distance_m: true, duration_min: true, elevation_up_m: true },
      _max: { started_at: true },
    });
    return new Map(
      groups.map((group) => [
        group.bike_id,
        {
          ride_count: group._count._all,
          ride_km: Math.floor((group._sum.distance_m ?? 0) / 1000),
          ride_time_min: group._sum.duration_min ?? 0,
          ride_elevation_m: group._sum.elevation_up_m ?? 0,
          last_ride_at: group._max.started_at?.toISOString() ?? null,
        },
      ]),
    );
  }

  // Serves an Archived Bike too: its detail, its parts and its history stay readable, and
  // the client derives the read-only state from is_deleted.
  async findByID(id: number, userId: number): Promise<ResponseRiddenBikeDto> {
    const bike = await this.findOwnedBike(id, userId, { includeArchived: true });
    const rides = await this.rideSums([id]);
    return { ...bike, ...(rides.get(id) ?? NO_RIDES) };
  }

  // Corrects a bike the caller owns. The client sends the type by name and the photo as a
  // file, exactly as create does, so both are resolved here rather than by the caller. Only
  // the fields that arrived are written: a form that did not ask about a field must never
  // blank it.
  async update(
    id: number,
    userId: number,
    updateBikeDto: UpdateBikeDto,
    image?: Express.Multer.File,
  ): Promise<ResponseBikeDto> {
    await this.findOwnedBike(id, userId);
    await this.billingService.refuseLockedBike(id, userId);

    const { bike_type: bikeTypeName, ...bikeFields } = updateBikeDto;
    const data: Prisma.bikesUncheckedUpdateInput = { ...bikeFields };

    if (bikeTypeName !== undefined) {
      const bikeType = await this.prisma.bike_types.findUnique({ where: { type: bikeTypeName } });
      if (!bikeType) {
        throw new NotFoundException(`Bike type "${bikeTypeName}" not found`);
      }
      data.bike_type_id = bikeType.id;
    }

    if (image) {
      const imageUrl = await this.storeFile(image);
      // A failed upload leaves the photo the bike already has; the rest of the form still
      // saves, so the owner does not lose what they typed to a storage outage.
      if (imageUrl) {
        data.image_url = imageUrl;
      }
    }

    return toBikeDto(await this.prisma.bikes.update({ where: { id }, data, include: bikeInclude }));
  }

  // Archiving. The bike leaves the garage and every total, keeping its whole history.
  // The Strava pairing goes with it: strava.service resolves a bike by gear id without
  // asking whether it is archived, so a paired Archived Bike would go on collecting
  // kilometres onto parts nobody is watching. Its unresolved pending activities are
  // discarded for the same reason - left alone they ask which bike a ride belongs to,
  // a question whose only answer is the bike just archived (ADR 0024).
  async archive(id: number, userId: number): Promise<ResponseBikeDto> {
    const { strava_gear_id: gearId } = await this.findOwnedBike(id, userId);

    return await this.prisma.$transaction(async (db) => {
      const bike = await db.bikes.update({
        where: { id },
        data: { is_deleted: true, deleted_at: new Date(), strava_gear_id: null, strava_name: null },
        include: bikeInclude,
      });

      // Only the rides parked against this bike's own gear. A pending activity carrying
      // no gear, or another bike's, still has an answer the owner can give.
      if (gearId) {
        await db.strava_pending_activities.deleteMany({
          where: { user_id: userId, gear_id: gearId, resolved_at: null },
        });
      }

      return toBikeDto(bike);
    });
  }

  // Back into use. The Strava pairing is not restored - the owner picks the gear again.
  async unarchive(id: number, userId: number): Promise<ResponseBikeDto> {
    await this.findOwnedBike(id, userId, { includeArchived: true });
    return toBikeDto(
      await this.prisma.bikes.update({
        where: { id },
        data: { is_deleted: false, deleted_at: null },
        include: bikeInclude,
      }),
    );
  }

  // Destroys the bike and, by the foreign keys, everything belonging to it. Archiving
  // comes first and the server holds that order however the request is made, so the
  // irreversible act is never one call away from a live bike.
  async deleteHard(id: number, userId: number): Promise<ResponseBikeDto> {
    const bike = await this.findOwnedBike(id, userId, { includeArchived: true });
    if (bike.is_deleted !== true) {
      throw new ConflictException(`Bike with ID ${id} must be archived before it can be deleted`);
    }
    // The foreign keys take the rides, services, parts, intervals and snoozes with it. The
    // files in R2 are not reached by any cascade: this is the single point where their keys
    // are handed to the deletion queue once ADR 0025 builds it.
    return toBikeDto(await this.prisma.bikes.delete({ where: { id }, include: bikeInclude }));
  }

  // Returns the bike only if it belongs to the user; otherwise 404 (no ownership leak).
  private async findOwnedBike(id: number, userId: number, options?: OwnedBikeOptions): Promise<ResponseBikeDto> {
    const bike = await this.prisma.bikes.findFirst({
      where: ownedBikeWhere(id, userId, options),
      include: bikeInclude,
    });
    if (!bike) {
      throw new NotFoundException(`Bike with ID ${id} not found`);
    }
    return toBikeDto(bike);
  }

  // Uploads a photo received as FILE to cloud storage.
  private async storeFile(image: Express.Multer.File): Promise<string | undefined> {
    try {
      return await this.storageService.uploadImageR2CloudFare(image.buffer, 'bikes');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to upload image to cloud: ${message}`);
      return undefined; // Return undefined to indicate failure
    }
  }
  // Uploads a photo received as an EXTERNAL URL to cloud storage. The URL is attacker-chosen,
  // so the download refuses internal addresses (SSRF) - see safe-image-download.
  private async storeFileFromUrl(url: string): Promise<string | undefined> {
    let file: Buffer;
    try {
      file = await downloadPublicImage(url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Unreachable, too big or pointing inside our network all mean no image; the bike
      // still saves, as it does for a failed upload.
      this.logger.warn({ custom: true }, `Rejected external image URL: ${message}`);
      return undefined;
    }
    try {
      // Nothing cropped this one to the frame the garage draws, so it is padded into it.
      return await this.storageService.uploadImageR2CloudFare(file, 'bikes', true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Failed to upload image to cloud: ${message}`);
      return undefined; // Return undefined to indicate failure
    }
  }
}

// Every bike read carries its type row, so the response can name the type rather than hand
// out an id the client has no way to resolve.
const bikeInclude = { bike_types: true } satisfies Prisma.bikesInclude;

type BikeRow = bikes & { bike_types?: { type: string | null } | null };

type RideSums = Omit<ResponseRiddenBikeDto, keyof ResponseBikeDto>;

const NO_RIDES: RideSums = { ride_count: 0, ride_km: 0, ride_time_min: 0, ride_elevation_m: 0, last_ride_at: null };

// Prisma hands a Decimal column back as a Decimal object, which serialises as neither a
// number nor anything a client can do arithmetic on. Costs are narrowed the same way, so
// the weight follows them rather than inventing a second convention.
function toBikeDto(bike: BikeRow): ResponseBikeDto {
  const { bike_types, ...fields } = bike;
  return {
    ...fields,
    bike_weight_kg: bike.bike_weight_kg === null ? null : Number(bike.bike_weight_kg),
    bike_type: bike_types?.type ?? null,
  };
}
