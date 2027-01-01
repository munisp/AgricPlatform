import { runRepositoryContract, type RepositoryContractCase } from './cases';
import { InMemoryFarmActivityRepository } from '../../src/modules/farms/farm-activity.repository';
import { InMemoryFarmExpenseAllocationRepository } from '../../src/modules/farms/farm-expense-allocation.repository';
import { InMemoryFarmExpenseRepository } from '../../src/modules/farms/farm-expense.repository';
import { InMemoryFarmPlotRepository } from '../../src/modules/farms/farm-plot.repository';
import { InMemoryHarvestRecordRepository } from '../../src/modules/farms/harvest-record.repository';
import { InMemoryCropPlantingRepository } from '../../src/modules/farms/crop-planting.repository';
import { InMemoryTrialObservationRepository } from '../../src/modules/agronomy/calibration/trial-observation.repository';
import { InMemoryFarmerRepository } from '../../src/modules/farmers/farmer.repository';
import { InMemoryLedgerEntryRepository } from '../../src/modules/payments/ledger-entry.repository';
import { InMemoryMarketplaceListingRepository } from '../../src/modules/marketplace/listing.repository';
import { InMemoryMarketplaceOfferRepository } from '../../src/modules/marketplace/offer.repository';
import { InMemoryMarketplaceOrderRepository } from '../../src/modules/marketplace/order.repository';
import { InMemoryEscrowAgreementRepository } from '../../src/modules/payments/escrow-agreement.repository';
import { InMemorySupplierQuoteRepository } from '../../src/modules/procurement/supplier-quote.repository';
import { InMemoryPurchaseOrderRepository } from '../../src/modules/procurement/purchase-order.repository';
import { InMemoryFieldAgentRepository } from '../../src/modules/field-agents/field-agent.repository';
import { InMemoryAgentVisitRepository } from '../../src/modules/field-agents/agent-visit.repository';
import { InMemoryTraceabilityLotRepository } from '../../src/modules/traceability/lot.repository';
import { InMemoryProcessingBatchRepository } from '../../src/modules/traceability/processing.repository';
import { InMemoryQualityCheckRepository } from '../../src/modules/traceability/quality.repository';
import { InMemoryTraceabilityEventRepository } from '../../src/modules/traceability/event.repository';
import { InMemoryChatConversationRepository } from '../../src/modules/chat/conversation.repository';
import { InMemoryChatMessageRepository } from '../../src/modules/chat/message.repository';

const bind = <C extends keyof RepositoryContractCaseMap>(
  name: C,
): RepositoryContractCaseMap[C]['repo'] => {
  switch (name) {
    case 'farmer':
      return new InMemoryFarmerRepository();
    case 'ledgerEntry':
      return new InMemoryLedgerEntryRepository();
    case 'farmPlot':
      return new InMemoryFarmPlotRepository();
    case 'cropPlanting':
      return new InMemoryCropPlantingRepository();
    case 'farmExpense':
      return new InMemoryFarmExpenseRepository();
    case 'farmExpenseAllocation':
      return new InMemoryFarmExpenseAllocationRepository();
    case 'farmActivity':
      return new InMemoryFarmActivityRepository();
    case 'trialObservation':
      return new InMemoryTrialObservationRepository();
    case 'harvestRecord':
      return new InMemoryHarvestRecordRepository();
    default:
      throw new Error(`No in-memory binding for ${name}`);
  }
};

describe('in-memory repository contract', () => {
  runRepositoryContract(bind);
});
