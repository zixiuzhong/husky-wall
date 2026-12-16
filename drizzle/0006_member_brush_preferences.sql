CREATE TABLE `member_brush_settings` (
	`member_id` text PRIMARY KEY NOT NULL,
	`settings` text,
	`revision` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
