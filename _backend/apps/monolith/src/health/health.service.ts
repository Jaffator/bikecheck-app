import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface HealthStatus {
  status: 'ok';
  // Chunks in the `manuals` schema (ADR 0050); compared after `manuals:push`, 0 when never pushed.
  manualsChunks: number;
}

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  // Touches Postgres so a dead database fails the probe too.
  async check(): Promise<HealthStatus> {
    const [table] = await this.prisma.$queryRaw<{ exists: boolean }[]>`
      SELECT to_regclass('manuals.chunks') IS NOT NULL AS exists`;
    if (!table.exists) return { status: 'ok', manualsChunks: 0 };

    const [chunks] = await this.prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*) AS count FROM manuals.chunks`;
    return { status: 'ok', manualsChunks: Number(chunks.count) };
  }
}
