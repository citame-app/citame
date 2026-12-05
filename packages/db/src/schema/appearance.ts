import { pgTable, text } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { timestamptz } from "./helpers";

/** The theme each person chose; it follows them between the web and the desktop. */
export const userAppearance = pgTable("user_appearance", {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  themeId: text().notNull(),
  updatedAt: timestamptz()
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
