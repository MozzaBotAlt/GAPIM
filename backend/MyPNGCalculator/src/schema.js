import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"

export const gradeThresholds = pgTable("grade_thresholds", {
  id: text("id").primaryKey(),
  grades: jsonb("grades").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})
