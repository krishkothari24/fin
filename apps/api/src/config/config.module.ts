import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { validateEnv } from "./env.validation";
import { takeTrialConfiguration } from "./trial-configuration";

const trial = process.env.FIN_LOCAL_TRIAL ? takeTrialConfiguration() : undefined;

/** Global config: loads .env and validates it once at startup. */
@Module({
  imports: [
    ConfigModule.forRoot(
      trial
        ? {
            isGlobal: true,
            ignoreEnvFile: true,
            ignoreEnvVars: true,
            skipProcessEnv: true,
            load: [() => trial],
          }
        : {
            isGlobal: true,
            ignoreEnvFile: !!process.env.FIN_LOCAL_DIR || process.env.NODE_ENV === "test",
            validate: validateEnv,
            envFilePath: [".env"],
          },
    ),
  ],
})
export class AppConfigModule {}
