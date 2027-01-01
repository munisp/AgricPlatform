import { Module } from '@nestjs/common';
import { PestMeshController } from './pest-mesh.controller.js';
import { PestMeshService } from './pest-mesh.service.js';

/**
 * Wave AG6 innovation I1 — pest outbreak early-warning mesh.
 * DatabaseModule provides PEST_MESH_REPORT_REPOSITORY (pg in production,
 * in-memory otherwise); DomainEventsService publishes outbreak crossings.
 */
@Module({
  controllers: [PestMeshController],
  providers: [PestMeshService],
  exports: [PestMeshService]
})
export class PestMeshModule {}
