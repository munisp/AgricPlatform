import { Module } from '@nestjs/common';
import { FarmsModule } from '../farms/farms.module.js';
import { AgronomyController } from './agronomy.controller.js';
import { AgronomyService } from './agronomy.service.js';

/**
 * Wave AG1: agronomy layer — the OpenAgri capabilities (weather/THI/spray/
 * UAV, FAO-56 irrigation, GDD pest models, OCSM JSON-LD, GeoID registry)
 * re-implemented natively in the AgricPlatform runtime (NestJS/TypeScript)
 * instead of running the upstream Python services. Stateless compute over
 * provider drivers; farm state stays in the farms module. All external
 * access is fail-closed via driver ports — stub fixtures are the labelled
 * default, live drivers 503 rather than substitute data.
 */
@Module({
  imports: [FarmsModule],
  controllers: [AgronomyController],
  providers: [AgronomyService],
  exports: [AgronomyService]
})
export class AgronomyModule {}
