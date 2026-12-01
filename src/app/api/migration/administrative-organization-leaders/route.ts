import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { HttpMessages } from "@/common/response/messages";
import { NextRequest, NextResponse } from "next/server";
import { notFound, requireActiveAdmin } from "@/lib/production-guards";
import { MigrationService } from "@/app/api/services/migration.service";
import { logger } from "@/lib/logger";

export async function POST(request: NextRequest) {
  if (process.env.ENABLE_ADMIN_MIGRATIONS !== "true") return notFound();
  try {
    const authResponse = await requireActiveAdmin();
    if (authResponse instanceof NextResponse) return authResponse;

    logger.info(`Migration started by user ${authResponse.userId}`);

    const result = await MigrationService.importAdministrativeOrganizationsLeaders(authResponse);

    logger.info(
      { imported: result.imported, skipped: result.skipped, errors: result.errors.length },
      "Migration completed",
    );

    const response = HttpResponse.success(HttpMessages.migration.administrativeOrganizationLeadersImportSuccess, {
      imported: result.imported,
      skipped: result.skipped,
      total: result.total,
      errors: result.errors,
    });

    return handleHttpResponse(response);
  } catch (error: any) {
    logger.error({ error: error.message, stack: error.stack, }, "Migration failed");
    const response = HttpResponse.internalServerError(HttpMessages.error.internalServerError, {});
    return handleHttpResponse(response);
  }
}
