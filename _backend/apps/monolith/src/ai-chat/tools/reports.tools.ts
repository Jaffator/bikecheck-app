import { Prisma, type report_kind } from '@prisma/client';
import { z } from 'zod';
import type { PrismaService } from '../../../prisma/prisma.service';
import { decodeCursor, encodeCursor, type Cursor } from './cursor';
import { dateRange, isoDay } from './tool-dates';
import { optionalId, optionalText } from './tool-input';
import { narrowed, withUnfilteredFallback, type PageTool, type ToolPage } from './tool-page';

// What a Share Link is doing. It takes both flags to tell the three apart, which is why the
// state is composed here rather than handed out as `is_public` and `revoked` (ADR 0011).
export type ReportState = 'unpublished' | 'published' | 'revoked';

// One Report the user has made. The public token and the snapshot are never read - a share link
// the owner has not sent is not the chat's to give out.
export interface ReportRow {
  report_id: number;
  kind: 'SERVICE' | 'BIKE';
  bike_id: number;
  state: ReportState;
  // ISO day the Report was made.
  created_at: string;
  view_count: number;
  // ISO day, or null on a Report nobody has opened.
  last_viewed_at: string | null;
}

const listReportsInput = z.object({
  bike_id: optionalId().describe('Only reports made for this bike, from get_garage.'),
  from: optionalText().describe(
    'Made on or after this ISO day, e.g. "2026-01-01". Omit unless the question names a period.',
  ),
  to: optionalText().describe('Made on or before this ISO day. Omit unless the question names a period.'),
  cursor: optionalText().describe('next_cursor of the previous page. Omit for the first page.'),
});

export type ListReportsInput = z.infer<typeof listReportsInput>;

export type ReportsToolSet = {
  list_reports: PageTool<ListReportsInput, ReportRow>;
};

const LIST_REPORTS_DESCRIPTION =
  'The reports the user has exported, newest first: which document each one is - SERVICE for one ' +
  'occasion, BIKE for the bike with its components, its history or both, called Bike Report, in ' +
  'Czech "Report kola" - which bike it was made for, how often it has been opened, and what its ' +
  'link is doing: "unpublished" means made but never opened to anyone, "published" means the link ' +
  'is live, "revoked" means it is closed for good. The link itself is never returned and you ' +
  'cannot hand it out. A report outlives the bike it describes, so a bike_id that is in no bike of ' +
  'the garage is a bike the user has deleted.';

// The chat names a Report as the app does, so the frozen older kinds read as a Bike Report.
const KIND_NAME: Record<report_kind, ReportRow['kind']> = {
  SERVICE: 'SERVICE',
  BIKE: 'BIKE',
  PERIOD: 'BIKE',
  BIKECHECK: 'BIKE',
};

// One page of reports. A thin row and few per owner, so a page is a whole list many times over.
const PAGE_SIZE = 50;

// Newest report first, and the row id to break a tie. `created_at` is never missing, so nulls
// never place.
const reportsOrder = [{ created_at: 'desc' }, { id: 'desc' }] satisfies Prisma.reportsOrderByWithRelationInput[];

// Everything a row is made of and nothing else. `public_token` and `snapshot` are not selected -
// what is not read cannot leak into an answer.
const reportsSelect = {
  id: true,
  kind: true,
  bike_id: true,
  is_public: true,
  revoked: true,
  view_count: true,
  last_viewed_at: true,
  created_at: true,
} satisfies Prisma.reportsSelect;

type ReportRecord = Prisma.reportsGetPayload<{ select: typeof reportsSelect }>;

// The sharing axis of the catalogue: which documents the user has made and what their links do.
// Ownership is written here, and `userId` lives in the closure, in no schema the model can fill.
export function reportsTools(prisma: PrismaService, userId: number): ReportsToolSet {
  // One page, named so the empty-page fallback can ask the very same question with no
  // filters on it at all.
  const list = async (input: ListReportsInput): Promise<ToolPage<ReportRow>> => {
    const filter = reportsWhere(userId, input);
    const after = pageStart(decodeCursor(input.cursor));
    const where = after === undefined ? filter : { ...filter, AND: [after] };

    // One more row than a page, which is how the end of the list is recognised.
    const [found, total_count] = await Promise.all([
      prisma.reports.findMany({
        where,
        orderBy: reportsOrder,
        take: PAGE_SIZE + 1,
        select: reportsSelect,
      }),
      prisma.reports.count({ where: filter }),
    ]);

    const cut = found.length > PAGE_SIZE;
    const reports = cut ? found.slice(0, PAGE_SIZE) : found;
    const rows = reports.map(toReportRow);
    const last = reports.at(-1);

    if (!cut || last === undefined) {
      return await withUnfilteredFallback({ rows, total_count }, narrowed(input), () =>
        list(listReportsInput.parse({})),
      );
    }

    return { rows, total_count, truncated: true, next_cursor: encodeCursor(sortKeyOf(last), last.id) };
  };

  return {
    list_reports: { description: LIST_REPORTS_DESCRIPTION, inputSchema: listReportsInput, execute: list },
  };
}

// Ownership plus whatever the model asked to narrow by. The bike is not joined on purpose, so a
// report of a deleted bike still reads (ADR 0011).
function reportsWhere(userId: number, input: Partial<ListReportsInput>): Prisma.reportsWhereInput {
  const made = dateRange(input.from, input.to);

  return {
    user_id: userId,
    ...(input.bike_id === undefined ? {} : { bike_id: input.bike_id }),
    ...(made === undefined ? {} : { created_at: made }),
  };
}

// Where the next page carries on, for `created_at DESC, id DESC`.
function pageStart(cursor: Cursor | null): Prisma.reportsWhereInput | undefined {
  if (cursor === null) return undefined;

  const at = new Date(cursor.sortKey);
  if (Number.isNaN(at.getTime())) return undefined;

  return { OR: [{ created_at: { lt: at } }, { created_at: at, id: { lt: cursor.id } }] };
}

function sortKeyOf(report: ReportRecord): string {
  return report.created_at.toISOString();
}

function toReportRow(report: ReportRecord): ReportRow {
  return {
    report_id: report.id,
    kind: KIND_NAME[report.kind],
    bike_id: report.bike_id,
    state: stateOf(report),
    created_at: isoDay(report.created_at),
    view_count: report.view_count,
    last_viewed_at: isoDay(report.last_viewed_at),
  };
}

// Revoked first: a revoked link was published once, so the published flag stays set behind it.
function stateOf(report: ReportRecord): ReportState {
  if (report.revoked) return 'revoked';

  return report.is_public ? 'published' : 'unpublished';
}
