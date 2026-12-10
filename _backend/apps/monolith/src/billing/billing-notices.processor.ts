import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DEFAULT_TIME_ZONE } from '../service-tracking/plan-reminder';
import { BILLING_NOTICES_QUEUE, DAILY_NOTICES_JOB, DAILY_NOTICES_PATTERN } from './billing-notices';
import { BillingNoticesService } from './billing-notices.service';

@Processor(BILLING_NOTICES_QUEUE)
export class BillingNoticesProcessor extends WorkerHost implements OnModuleInit {
  constructor(
    @InjectPinoLogger(BillingNoticesProcessor.name) private readonly logger: PinoLogger,
    @InjectQueue(BILLING_NOTICES_QUEUE) private readonly queue: Queue,
    private readonly notices: BillingNoticesService,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      DAILY_NOTICES_JOB,
      { pattern: DAILY_NOTICES_PATTERN, tz: DEFAULT_TIME_ZONE },
      { name: DAILY_NOTICES_JOB },
    );
  }

  async process(job: Job): Promise<void> {
    if (job.name === DAILY_NOTICES_JOB) await this.notices.sendDaily(new Date());
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error): void {
    this.logger.error({ err: error.message, jobId: job.id }, 'Job billing notices failed: ' + job.name);
  }
}
