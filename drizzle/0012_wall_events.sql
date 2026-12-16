CREATE TABLE `wall_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sort_at` integer NOT NULL,
	`legacy_day` integer,
	`type` text NOT NULL,
	`member_id` text NOT NULL,
	`board` text,
	`post_id` text,
	`comment_id` text,
	`action` text,
	`team_name` text,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`post_id`) REFERENCES `posts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`comment_id`) REFERENCES `comments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wall_events_comment_id_unique` ON `wall_events` (`comment_id`);--> statement-breakpoint
CREATE INDEX `wall_events_time` ON `wall_events` (`sort_at`,`id`);--> statement-breakpoint
CREATE INDEX `wall_events_type` ON `wall_events` (`type`,`sort_at`,`id`);--> statement-breakpoint
CREATE INDEX `wall_events_board` ON `wall_events` (`board`,`sort_at`,`id`);--> statement-breakpoint
CREATE INDEX `wall_events_post` ON `wall_events` (`post_id`);
--> statement-breakpoint
-- Reporting slot 2 is the beginning of the team history. Older wallets only
-- describe a current roster, with no record of when anyone joined or left.
INSERT INTO reporting_start(id,started_at) VALUES(2,unixepoch()*1000);
--> statement-breakpoint
-- A date-only registration sorts at 05:00 UTC, which is inside the recorded
-- Boston day on both standard and daylight time. Its displayed time stays null.
INSERT INTO wall_events(sort_at,legacy_day,type,member_id)
  SELECT (joined_day*24 + 5)*3600000,joined_day,'registration',id
  FROM members WHERE joined_day IS NOT NULL;
--> statement-breakpoint
INSERT INTO wall_events(sort_at,type,member_id,board,post_id)
  SELECT round((julianday(json_extract(body,'$.createdAt'))-2440587.5)*86400000),
    'post',member_id,board,id
  FROM posts WHERE julianday(json_extract(nullif(body,''),'$.createdAt')) IS NOT NULL
  ORDER BY sequence;
--> statement-breakpoint
INSERT INTO wall_events(sort_at,type,member_id,board,post_id,comment_id)
  SELECT round((julianday(c.created_at)-2440587.5)*86400000),'comment',c.member_id,p.board,p.id,c.id
  FROM comments c JOIN posts p ON p.id=c.post_id
  WHERE p.body<>'' AND julianday(c.created_at) IS NOT NULL ORDER BY c.sequence;
