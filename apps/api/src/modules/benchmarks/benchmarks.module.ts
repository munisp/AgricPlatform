import { Module } from '@nestjs/common';
import { BenchmarksController } from './benchmarks.controller.js';
import { BenchmarksService } from './benchmarks.service.js';

/**
 * Wave AG6 innovation I3 — village benchmark (k-anonymised yield
 * percentiles per H3 cell x crop x season).
 */
@Module({
  controllers: [BenchmarksController],
  providers: [BenchmarksService],
  exports: [BenchmarksService]
})
export class BenchmarksModule {}
