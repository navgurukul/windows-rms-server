CREATE TABLE "software_dispatch_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"device_id" integer,
	"serial_number" varchar(100),
	"software_name" varchar(255) NOT NULL,
	"event_type" varchar(30) DEFAULT 'offer' NOT NULL,
	"client_ip" varchar(100),
	"created_at" timestamp DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
ALTER TABLE "software_dispatch_logs" ADD CONSTRAINT "software_dispatch_logs_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_software_dispatch_device_sw" ON "software_dispatch_logs" USING btree ("device_id","software_name","event_type");--> statement-breakpoint
CREATE INDEX "idx_software_dispatch_created_at" ON "software_dispatch_logs" USING btree ("created_at");