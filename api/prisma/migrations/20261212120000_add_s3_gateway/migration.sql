-- AlterTable
ALTER TABLE "api_keys" ADD COLUMN     "encrypted_secret" TEXT,
ADD COLUMN     "s3_enabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "storage_objects" ADD COLUMN     "etag" TEXT,
ADD COLUMN     "user_metadata" JSONB;

-- CreateTable
CREATE TABLE "s3_multipart_uploads" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "bucket_id" UUID NOT NULL,
    "api_key_id" UUID,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "user_metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "s3_multipart_uploads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "s3_multipart_parts" (
    "upload_id" UUID NOT NULL,
    "part_number" INTEGER NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "etag" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "s3_multipart_parts_pkey" PRIMARY KEY ("upload_id","part_number")
);

-- CreateIndex
CREATE INDEX "s3_multipart_uploads_created_at_idx" ON "s3_multipart_uploads"("created_at");

-- AddForeignKey
ALTER TABLE "s3_multipart_uploads" ADD CONSTRAINT "s3_multipart_uploads_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_multipart_uploads" ADD CONSTRAINT "s3_multipart_uploads_bucket_id_fkey" FOREIGN KEY ("bucket_id") REFERENCES "buckets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "s3_multipart_parts" ADD CONSTRAINT "s3_multipart_parts_upload_id_fkey" FOREIGN KEY ("upload_id") REFERENCES "s3_multipart_uploads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

