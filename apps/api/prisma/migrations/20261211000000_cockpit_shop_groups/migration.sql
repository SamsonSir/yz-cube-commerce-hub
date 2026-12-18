CREATE TABLE "CockpitShopGroup" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "shops" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "revision" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "CockpitShopGroup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CockpitShopGroup_name_key" ON "CockpitShopGroup"("name");
ALTER TABLE "CockpitMember" ADD COLUMN "shopGroups" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
