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
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import {
  activityActionBodySchema,
  currentSlideBodySchema,
  qaToggleBodySchema,
  reactionsToggleBodySchema,
  wordVisibilityBodySchema,
  type ActivityActionBody,
  type WordVisibilityBody,
} from "@moddeck/shared";
import { z } from "zod";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import type { AuthUser } from "../auth/auth.types";
import { ZodBody } from "../common/api-error";
import { contentDisposition } from "./export/content-disposition";
import { ExportService } from "./export/export.service";
import { exportLang } from "./export/labels";
import { HistoryService } from "./history.service";
import { LiveService } from "./live.service";
import { SessionsService } from "./sessions.service";

// PATCH /sessions/{id} takes one change at a time: end the session, move to a slide, turn
// reactions on or off, or open or close Q&A.
const sessionPatchSchema = z.union([
  z.object({ status: z.literal("ended") }).strict(),
  currentSlideBodySchema.strict(),
  reactionsToggleBodySchema.strict(),
  qaToggleBodySchema.strict(),
]);

@Controller()
export class SessionsController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly live: LiveService,
    private readonly history: HistoryService,
    private readonly exports: ExportService,
  ) {}

  @Post("decks/:deckId/sessions")
  @UseGuards(AuthGuard)
  create(@CurrentUser() user: AuthUser, @Param("deckId") deckId: string) {
    return this.sessions.create(user.id, deckId);
  }

  // Session history (F10): every session of the host's decks, newest first.
  @Get("sessions")
  @UseGuards(AuthGuard)
  list(@CurrentUser() user: AuthUser) {
    return this.history.list(user.id);
  }

  // Results of an ended session, from PostgreSQL only. 409 SESSION_LIVE while it is open.
  @Get("sessions/:sessionId/results")
  @UseGuards(AuthGuard)
  results(@CurrentUser() user: AuthUser, @Param("sessionId") id: string) {
    return this.history.results(user.id, id);
  }

  // ZIP of polls.csv, wordcloud.csv and questions.csv for an ended session. `lang` (th or en)
  // picks the header language. 409 SESSION_LIVE while it is open, like the results.
  @Get("sessions/:sessionId/export")
  @UseGuards(AuthGuard)
  async export(
    @CurrentUser() user: AuthUser,
    @Param("sessionId") id: string,
    @Query("lang") lang: unknown,
  ) {
    const { filename, zip } = await this.exports.export(user.id, id, exportLang(lang));
    return new StreamableFile(zip, {
      type: "application/zip",
      disposition: contentDisposition(filename),
      length: zip.byteLength,
    });
  }

  // Deletes an ended session and everything it left behind. No undo: the page confirms first.
  @Delete("sessions/:sessionId")
  @HttpCode(204)
  @UseGuards(AuthGuard)
  remove(@CurrentUser() user: AuthUser, @Param("sessionId") id: string) {
    return this.history.remove(user.id, id);
  }

  @Get("sessions/:sessionId")
  @UseGuards(AuthGuard)
  get(@CurrentUser() user: AuthUser, @Param("sessionId") id: string) {
    return this.sessions.get(user.id, id);
  }

  // Presenter control and the audience screen start from this, then follow the socket.
  @Get("sessions/:sessionId/live")
  @UseGuards(AuthGuard)
  liveView(@CurrentUser() user: AuthUser, @Param("sessionId") id: string) {
    return this.live.view(user.id, id);
  }

  @Patch("sessions/:sessionId")
  @UseGuards(AuthGuard)
  update(
    @CurrentUser() user: AuthUser,
    @Param("sessionId") id: string,
    @Body(new ZodBody(sessionPatchSchema)) body: z.infer<typeof sessionPatchSchema>,
  ) {
    if ("currentSlideId" in body) return this.live.moveTo(user.id, id, body.currentSlideId);
    if ("reactionsEnabled" in body)
      return this.live.setReactions(user.id, id, body.reactionsEnabled);
    if ("qaOpen" in body) return this.live.setQa(user.id, id, body.qaOpen);
    return this.sessions.end(user.id, id);
  }

  // Start, stop, show results, reopen (with an optional countdown).
  @Patch("sessions/:sessionId/activities/:activityId")
  @UseGuards(AuthGuard)
  act(
    @CurrentUser() user: AuthUser,
    @Param("sessionId") id: string,
    @Param("activityId") activityId: string,
    @Body(new ZodBody(activityActionBodySchema)) body: ActivityActionBody,
  ) {
    return this.live.act(user.id, id, activityId, body);
  }

  // Hide or show one Word Cloud word (a rude or off-topic one). `wordKey` is the normalized word,
  // URL-encoded: Thai and any other text goes through encodeURIComponent.
  @Patch("sessions/:sessionId/activities/:activityId/words/:wordKey")
  @UseGuards(AuthGuard)
  setWordHidden(
    @CurrentUser() user: AuthUser,
    @Param("sessionId") id: string,
    @Param("activityId") activityId: string,
    @Param("wordKey") wordKey: string,
    @Body(new ZodBody(wordVisibilityBodySchema)) body: WordVisibilityBody,
  ) {
    return this.live.setWordHidden(user.id, id, activityId, wordKey, body.hidden);
  }
}
