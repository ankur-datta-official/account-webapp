import { Module } from '@nestjs/common';

import { AccountsController } from './accounts.controller';
import { AdminController } from './admin.controller';
import { BalanceSheetController } from './balance-sheet.controller';
import { DashboardSummaryController } from './dashboard-summary.controller';
import { PrismaModule } from './database/prisma.module';
import { LedgerController } from './ledger.controller';
import { MeController } from './me.controller';
import { ProfitLossController } from './profit-loss.controller';
import { TrialBalanceController } from './trial-balance.controller';
import { VouchersController } from './vouchers.controller';

@Module({
  imports: [PrismaModule],
  controllers: [
    MeController,
    AdminController,
    AccountsController,
    VouchersController,
    LedgerController,
    TrialBalanceController,
    ProfitLossController,
    BalanceSheetController,
    DashboardSummaryController,
  ],
})
export class AppModule {}
