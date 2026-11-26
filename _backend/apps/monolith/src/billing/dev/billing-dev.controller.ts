import { Body, Controller, Put } from '@nestjs/common';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ResponseBillingMeDto } from '../dto/response-billing-me.dto';
import { BillingDevService } from './billing-dev.service';
import { SetDevEntitlementDto } from './dto/set-dev-entitlement.dto';

@Controller('billing/dev')
export class BillingDevController {
  constructor(private readonly billingDevService: BillingDevService) {}

  // ---------- PUT a Pro state (development only) ----------
  @ApiOperation({ summary: "Development only: put the account into a Pro state and set the month's AI questions" })
  @ApiResponse({ status: 200, type: ResponseBillingMeDto })
  @Put('entitlement')
  async setEntitlement(
    @CurrentUser('userId') userId: string,
    @Body() body: SetDevEntitlementDto,
  ): Promise<ResponseBillingMeDto> {
    return await this.billingDevService.setEntitlement(Number(userId), body);
  }
}
