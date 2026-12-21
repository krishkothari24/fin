import { Module } from "@nestjs/common";
import { GoalsController } from "./goals.controller";
import { GoalsService } from "./goals.service";

@Module({
  controllers: [GoalsController],
  exports: [GoalsService],
  providers: [GoalsService],
})
export class GoalsModule {}
