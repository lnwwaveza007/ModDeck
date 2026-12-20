import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  createGuestUserBodySchema,
  setGuestUserStatusBodySchema,
  type CreateGuestUserBody,
  type GuestUserView,
  type SetGuestUserStatusBody,
  type UserSummary,
} from "@moddeck/shared";
import { ZodBody } from "../common/api-error";
import { AdminGuard } from "./admin.guard";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import type { AuthUser } from "./auth.types";
import { SignedInUser } from "./current-user.decorator";

// Admin tools. Only accounts on ADMIN_EMAILS get past AdminGuard.
@Controller("admin")
@UseGuards(AuthGuard, AdminGuard)
export class AdminController {
  constructor(private readonly auth: AuthService) {}

  // The impersonate picker: users whose email or name contains `q`.
  @Get("users")
  users(@Query("q") q: unknown): Promise<UserSummary[]> {
    return this.auth.searchUsers(typeof q === "string" ? q.slice(0, 254) : "");
  }

  // External Guest User management (MOD-64).
  @Get("guest-users")
  listGuestUsers(): Promise<GuestUserView[]> {
    return this.auth.listGuestUsers();
  }

  @Post("guest-users")
  createGuestUser(
    @SignedInUser() admin: AuthUser,
    @Body(new ZodBody(createGuestUserBodySchema)) body: CreateGuestUserBody,
  ): Promise<GuestUserView> {
    return this.auth.createGuestUser(body, admin);
  }

  @Patch("guest-users/:id")
  setGuestUserStatus(
    @SignedInUser() admin: AuthUser,
    @Param("id") id: string,
    @Body(new ZodBody(setGuestUserStatusBodySchema)) body: SetGuestUserStatusBody,
  ): Promise<GuestUserView> {
    return this.auth.setGuestUserDisabled(id, body.disabled, admin);
  }

  @Delete("guest-users/:id")
  @HttpCode(204)
  deleteGuestUser(@SignedInUser() admin: AuthUser, @Param("id") id: string): Promise<void> {
    return this.auth.deleteGuestUser(id, admin);
  }
}
