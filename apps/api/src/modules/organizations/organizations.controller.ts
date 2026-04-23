import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';

import {
  AuthenticatedUser,
  CurrentUser,
} from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgContextGuard } from '../auth/guards/org-context.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { OrganizationsService } from './organizations.service';

@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Permissions('organizations:create')
  @Post()
  create(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() dto: CreateOrganizationDto,
  ) {
    return this.organizationsService.create(currentUser, dto);
  }

  @UseGuards(JwtAuthGuard, OrgContextGuard, RolesGuard)
  @Permissions('organizations:read')
  @Get('current')
  findCurrent(@CurrentUser() currentUser: AuthenticatedUser) {
    return this.organizationsService.findCurrent(currentUser);
  }

  @UseGuards(JwtAuthGuard, OrgContextGuard, RolesGuard)
  @Permissions('organizations:read')
  @Get(':id')
  findOne(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.organizationsService.findOne(currentUser, id);
  }

  @UseGuards(JwtAuthGuard, OrgContextGuard, RolesGuard)
  @Permissions('organizations:update')
  @Patch(':id')
  update(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateOrganizationDto,
  ) {
    return this.organizationsService.update(currentUser, id, dto);
  }
}
