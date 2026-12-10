import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { BillingService } from './billing.service';
import { RedeemKeyDto } from './dto/redeem-key.dto';
import { ResponseBillingMeDto } from './dto/response-billing-me.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  // ---------- GET the account's plan ----------
  @ApiOperation({ summary: "The signed-in account's plan: its Pro, bike limit, locked bikes, AI questions and Key" })
  @ApiResponse({ status: 200, type: ResponseBillingMeDto })
  @Get('me')
  async me(@CurrentUser('userId') userId: string): Promise<ResponseBillingMeDto> {
    return await this.billingService.me(Number(userId));
  }

  // ---------- POST a Key ----------
  @ApiOperation({ summary: 'Redeem a Key for Pro over its months; one Key per account ever' })
  @ApiResponse({ status: 200, type: ResponseBillingMeDto })
  @ApiResponse({ status: 404, description: 'KEY_NOT_VALID' })
  @ApiResponse({ status: 409, description: 'KEY_USED_UP, KEY_ALREADY_USED, or ALREADY_PRO while paid Pro renews' })
  @ApiResponse({ status: 429, description: 'More than 5 attempts a minute' })
  // Per account (UserThrottlerGuard), so a key cannot be guessed.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('redeem-key')
  async redeemKey(@CurrentUser('userId') userId: string, @Body() body: RedeemKeyDto): Promise<ResponseBillingMeDto> {
    return await this.billingService.redeemKey(Number(userId), body.code);
  }

  // ---------- POST cancel paid Pro ----------
  @ApiOperation({ summary: 'Cancel renewing paid Pro: it runs to the end of the paid period, then nothing renews' })
  @ApiResponse({ status: 200, type: ResponseBillingMeDto })
  @ApiResponse({ status: 409, description: 'NOT_RENEWING' })
  @HttpCode(HttpStatus.OK)
  @Post('cancel')
  async cancel(@CurrentUser('userId') userId: string): Promise<ResponseBillingMeDto> {
    return await this.billingService.changePaid(Number(userId), 'cancel');
  }

  // ---------- POST resume paid Pro ----------
  @ApiOperation({ summary: 'Resume cancelled paid Pro while it still runs, so it renews again' })
  @ApiResponse({ status: 200, type: ResponseBillingMeDto })
  @ApiResponse({ status: 409, description: 'NOT_CANCELLED' })
  @HttpCode(HttpStatus.OK)
  @Post('resume')
  async resume(@CurrentUser('userId') userId: string): Promise<ResponseBillingMeDto> {
    return await this.billingService.changePaid(Number(userId), 'resume');
  }
}
