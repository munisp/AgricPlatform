import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsISO8601,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested
} from 'class-validator';
import type { User } from '@agric-platform/shared';
import {
  FARM_ACTIVITY_SOURCES,
  FARM_ACTIVITY_TYPES,
  FARM_EXPENSE_CATEGORIES,
  HARVEST_QUALITY_GRADES,
  HARVEST_UNITS,
  PLANTING_FAILURE_REASONS,
  PLANTING_STATUSES,
  SOIL_TYPES
} from '@agric-platform/shared';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { Authenticated } from '../../common/auth/roles.decorator.js';
import { RolesGuard } from '../../common/auth/roles.guard.js';
import type {
  CreateExpenseInput,
  CreatePlantingInput,
  CreatePlotInput,
  RecordHarvestInput,
  UpdatePlotInput
} from './farms.service.js';
import { FarmsService } from './farms.service.js';

class CreatePlotDto implements CreatePlotInput {
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsString()
  @MaxLength(100)
  state!: string;

  @IsString()
  @MaxLength(100)
  lga!: string;

  @IsNumber()
  centroidLat!: number;

  @IsNumber()
  centroidLong!: number;

  /** Raw GeoJSON Polygon/MultiPolygon geometry; structurally validated. */
  @IsOptional()
  boundaryGeojson?: unknown;

  @IsNumber()
  sizeHectares!: number;

  @IsOptional()
  @IsIn([...SOIL_TYPES])
  soilType?: CreatePlotInput['soilType'];

  /** GPS fix quality (metres) of the centroid capture (GAP-L10). */
  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracyMeters?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientId?: string;
}

class UpdatePlotDto implements UpdatePlotInput {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lga?: string;

  @IsOptional()
  @IsNumber()
  centroidLat?: number;

  @IsOptional()
  @IsNumber()
  centroidLong?: number;

  @IsOptional()
  boundaryGeojson?: unknown;

  @IsOptional()
  @IsNumber()
  sizeHectares?: number;

  @IsOptional()
  @IsIn([...SOIL_TYPES])
  soilType?: UpdatePlotInput['soilType'];

  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracyMeters?: number;
}

class ListPlotsQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  ownerUserId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;
}

class ExpenseAllocationDto {
  @IsString()
  @MaxLength(100)
  plantingId!: string;

  /** Percentage of the expense attributed to this planting; shares must total exactly 100. */
  @IsNumber()
  @Min(0.0001)
  sharePercent!: number;
}

class CreatePlantingDto implements CreatePlantingInput {
  @IsString()
  @MaxLength(100)
  crop!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  variety?: string;

  @IsString()
  @MaxLength(500)
  season!: string;

  @IsISO8601()
  plantedAt!: string;

  @IsOptional()
  @IsISO8601()
  expectedHarvestAt?: string;

  /**
   * A2: replant linkage — when set, must reference a FAILED planting on
   * the same plot (validated fail-closed in the service).
   */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  replantOfId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientId?: string;
}

class UpdatePlantingStatusDto {
  @IsIn([...PLANTING_STATUSES])
  status!: (typeof PLANTING_STATUSES)[number];

  /** Required when status = 'failed' (V-03 event contract input); rejected otherwise. */
  @IsOptional()
  @IsIn([...PLANTING_FAILURE_REASONS])
  failureReason?: (typeof PLANTING_FAILURE_REASONS)[number];
}

class RecordHarvestDto implements RecordHarvestInput {
  @IsISO8601()
  harvestedAt!: string;

  @IsNumber()
  @Min(0)
  quantity!: number;

  @IsIn([...HARVEST_UNITS])
  unit!: RecordHarvestInput['unit'];

  @IsOptional()
  @IsIn([...HARVEST_QUALITY_GRADES])
  qualityGrade?: RecordHarvestInput['qualityGrade'];
}

class CreateExpenseDto implements CreateExpenseInput {
  @IsIn([...FARM_EXPENSE_CATEGORIES])
  category!: CreateExpenseInput['category'];

  /**
   * A4 intercrop allocation: explicit per-planting percentage shares
   * (must reference plantings on this plot and total exactly 100).
   * Omit for a plot-level (shared) expense.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ExpenseAllocationDto)
  allocations?: ExpenseAllocationDto[];

  /** Minor units (kobo); integer, never a float. */
  @IsInt()
  @Min(0)
  amountKobo!: number;

  @IsISO8601()
  incurredAt!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

class SummaryQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  ownerUserId?: string;
}

/** Wave AG4: activity material (DTO classes must precede the controller —
 * decorator metadata evaluates at class-definition time). */
class ActivityMaterialDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  unit?: string;
}

class RecordActivityDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  id?: string;

  @IsOptional()
  @IsString()
  plantingId?: string;

  @IsIn(FARM_ACTIVITY_TYPES)
  type!: (typeof FARM_ACTIVITY_TYPES)[number];

  @IsISO8601()
  activityDate!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ActivityMaterialDto)
  materials?: ActivityMaterialDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsIn(FARM_ACTIVITY_SOURCES)
  source?: (typeof FARM_ACTIVITY_SOURCES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientId?: string;
}

@ApiTags('farms')
@Controller('farms')
@UseGuards(RolesGuard)
export class FarmsController {
  constructor(private readonly farms: FarmsService) {}

  /* ------------------------------ summary ------------------------------ */

  @Get('summary')
  @Authenticated()
  @ApiOperation({
    summary:
      'Per-owner aggregates (plot count, active plantings, harvest totals by crop). Non-admins always see their own.'
  })
  async summary(@Query() query: SummaryQuery, @CurrentUser() actor: User | null) {
    return { data: await this.farms.summary(actor, query.ownerUserId) };
  }

  /* ------------------------------- plots ------------------------------- */

  @Post('plots')
  @Authenticated()
  @ApiOperation({
    summary: 'Register a farm plot (owner = caller). Idempotency-Key supported.'
  })
  async createPlot(@Body() dto: CreatePlotDto, @CurrentUser() actor: User | null) {
    return { data: await this.farms.createPlot(actor, dto) };
  }

  @Get('plots')
  @Authenticated()
  @ApiOperation({
    summary:
      "List plots. Owner-scoped: non-admins only ever see their own; admins may filter by ownerUserId or see all."
  })
  async listPlots(@Query() query: ListPlotsQuery, @CurrentUser() actor: User | null) {
    return {
      data: await this.farms.listPlots(actor, {
        ownerUserId: query.ownerUserId,
        state: query.state
      })
    };
  }

  @Get('plots/:id')
  @Authenticated()
  @ApiOperation({ summary: 'Plot detail (owner or admin)' })
  async getPlot(@Param('id') id: string, @CurrentUser() actor: User | null) {
    return { data: await this.farms.getPlot(actor, id) };
  }

  @Get('plots/:id/boundary-audit')
  @Authenticated()
  @ApiOperation({
    summary:
      'Boundary area audit (owner or admin): walked GeoJSON boundary vs declared hectares, with quality checks and a review verdict'
  })
  async auditPlotBoundary(@Param('id') id: string, @CurrentUser() actor: User | null) {
    return { data: await this.farms.auditPlotBoundary(actor, id) };
  }

  @Patch('plots/:id')
  @Authenticated()
  @ApiOperation({
    summary: 'Update plot fields (owner or admin). Bumps the offline-sync version.'
  })
  async updatePlot(
    @Param('id') id: string,
    @Body() dto: UpdatePlotDto,
    @CurrentUser() actor: User | null
  ) {
    return { data: await this.farms.updatePlot(actor, id, dto) };
  }

  @Delete('plots/:id')
  @Authenticated()
  @ApiOperation({
    summary: 'Remove a plot and its plantings/harvests/expenses (owner or admin).'
  })
  async removePlot(@Param('id') id: string, @CurrentUser() actor: User | null) {
    return { data: await this.farms.removePlot(actor, id) };
  }

  /* ----------------------------- plantings ----------------------------- */

  @Post('plots/:plotId/plantings')
  @Authenticated()
  @ApiOperation({
    summary: 'Record a crop planting on a plot (owner or admin). Idempotency-Key supported.'
  })
  async createPlanting(
    @Param('plotId') plotId: string,
    @Body() dto: CreatePlantingDto,
    @CurrentUser() actor: User | null
  ) {
    return { data: await this.farms.createPlanting(actor, plotId, dto) };
  }

  @Get('plots/:plotId/plantings')
  @Authenticated()
  @ApiOperation({ summary: 'List plantings on a plot (owner or admin)' })
  async listPlantings(@Param('plotId') plotId: string, @CurrentUser() actor: User | null) {
    return { data: await this.farms.listPlantings(actor, plotId) };
  }

  @Patch('plantings/:id')
  @Authenticated()
  @ApiOperation({
    summary:
      "Transition a planting's status (growing → partially_harvested | harvested | failed; partially_harvested → harvested | failed; harvested/failed terminal). 'failed' requires failureReason. Owner or admin."
  })
  async updatePlantingStatus(
    @Param('id') id: string,
    @Body() dto: UpdatePlantingStatusDto,
    @CurrentUser() actor: User | null
  ) {
    return { data: await this.farms.updatePlantingStatus(actor, id, dto.status, { failureReason: dto.failureReason }) };
  }

  /* ------------------------------ harvests ----------------------------- */

  @Post('plantings/:plantingId/harvests')
  @Authenticated()
  @ApiOperation({
    summary:
      'Record a harvest pick against a planting; the first pick flips a growing planting to partially_harvested (A3). Idempotency-Key supported.'
  })
  async recordHarvest(
    @Param('plantingId') plantingId: string,
    @Body() dto: RecordHarvestDto,
    @CurrentUser() actor: User | null
  ) {
    return { data: await this.farms.recordHarvest(actor, plantingId, dto) };
  }

  @Get('plantings/:plantingId/harvests')
  @Authenticated()
  @ApiOperation({ summary: 'List harvest records for a planting (owner or admin)' })
  async listHarvests(@Param('plantingId') plantingId: string, @CurrentUser() actor: User | null) {
    return { data: await this.farms.listHarvests(actor, plantingId) };
  }

  @Get('plantings/:plantingId/expense-allocations')
  @Authenticated()
  @ApiOperation({
    summary: 'Expense-allocation shares touching a planting — per-crop P&L (owner or admin)'
  })
  async listPlantingExpenseAllocations(
    @Param('plantingId') plantingId: string,
    @CurrentUser() actor: User | null
  ) {
    return { data: await this.farms.listPlantingExpenseAllocations(actor, plantingId) };
  }

  /* ------------------------------ expenses ----------------------------- */

  @Post('plots/:plotId/expenses')
  @Authenticated()
  @ApiOperation({
    summary: 'Record a plot expense in kobo (owner or admin). Idempotency-Key supported.'
  })
  async createExpense(
    @Param('plotId') plotId: string,
    @Body() dto: CreateExpenseDto,
    @CurrentUser() actor: User | null
  ) {
    return { data: await this.farms.createExpense(actor, plotId, dto) };
  }

  @Get('plots/:plotId/expenses')
  @Authenticated()
  @ApiOperation({ summary: 'List expenses for a plot (owner or admin)' })
  async listExpenses(@Param('plotId') plotId: string, @CurrentUser() actor: User | null) {
    return { data: await this.farms.listExpenses(actor, plotId) };
  }

  /* ------------------------- activities (wave AG4) ---------------------- */

  @Post('plots/:plotId/activities')
  @Authenticated()
  @ApiOperation({
    summary:
      'Log a farm activity (owner or admin). Pass a client-generated id to make offline-queue replays idempotent — a replay returns the original record with replayed=true.'
  })
  async recordActivity(
    @Param('plotId') plotId: string,
    @Body() dto: RecordActivityDto,
    @CurrentUser() actor: User | null
  ) {
    return { data: await this.farms.recordActivity(actor, plotId, dto) };
  }

  @Get('plots/:plotId/activities')
  @Authenticated()
  @ApiOperation({ summary: 'List the activity log for a plot (owner or admin)' })
  async listActivities(
    @Param('plotId') plotId: string,
    @Query('plantingId') plantingId: string | undefined,
    @Query('type') type: string | undefined,
    @CurrentUser() actor: User | null
  ) {
    return {
      data: await this.farms.listActivities(actor, plotId, {
        ...(plantingId ? { plantingId } : {}),
        ...(type ? { type: type as never } : {})
      })
    };
  }
}
