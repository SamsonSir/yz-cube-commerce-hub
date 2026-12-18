import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { CommerceAccess, CommerceWrites, commerceViewer } from './cockpit-commerce';
import { commerceShop } from './cockpit-phase-settings';
import { Optimization } from './cockpit-optimization';
import type { ScopedRequest } from './cockpit-members';
@Controller('cockpit/commerce')
@UseGuards(CommerceAccess)
@UseInterceptors(CommerceWrites)
export class OptimizationController {
  constructor(private service: Optimization) {}
  @Get('optimize') list() {
    return this.service.list();
  }
  @Get('optimize/count') count(@Req() req: ScopedRequest) {
    const scope = commerceViewer(req);
    return {
      count:
        scope?.enabled && (scope.role === 'admin' || scope.shops.includes(commerceShop()))
          ? this.service.badgeCount()
          : 0,
    };
  }
  @Get('groups/items') liveItems() {
    return this.service.liveItems();
  }
  @Post('groups/items/move') moveItems(@Body() b: unknown) {
    return this.service.moveItems(b);
  }
  @Get('config/optimization') settings() {
    return this.service.settings();
  }
  @Post('config/optimization-preview') preview(@Body() b: unknown) {
    return this.service.standards(b, false);
  }
  @Post('config/optimization') save(@Body() b: unknown) {
    return this.service.standards(b, true);
  }
  @Post('optimize/:id/analyze') analyze(@Param('id', ParseIntPipe) id: number, @Body() b: unknown) {
    return this.service.analyze(id, b);
  }
  @Post('optimize/:id/:action') act(
    @Param('id', ParseIntPipe) id: number,
    @Param('action') action: string,
    @Body() b: unknown,
    @Req() req: ScopedRequest,
  ) {
    return this.service.act(id, action, b, req.userId || 'offline');
  }
}
