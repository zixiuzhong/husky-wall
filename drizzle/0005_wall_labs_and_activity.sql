CREATE TABLE `lab_settings` (
	`kind` text PRIMARY KEY NOT NULL,
	`draft` text,
	`published` text,
	`revision` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `member_daily` (
	`day` integer NOT NULL,
	`member_id` text NOT NULL,
	`active` integer DEFAULT 0 NOT NULL,
	`posts` integer DEFAULT 0 NOT NULL,
	`ink` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member_daily_day_member` ON `member_daily` (`day`,`member_id`);--> statement-breakpoint
CREATE INDEX `member_daily_member` ON `member_daily` (`member_id`,`day`);--> statement-breakpoint
CREATE TABLE `reporting_start` (
	`id` integer PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `members` ADD `joined_day` integer;
--> statement-breakpoint
INSERT INTO reporting_start (id, started_at) VALUES(1, unixepoch() * 1000);
