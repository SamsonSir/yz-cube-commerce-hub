CREATE TABLE "CockpitShopProfile" (
  "shopId" TEXT PRIMARY KEY,
  "ownerId" TEXT,
  "alias" TEXT NOT NULL DEFAULT '',
  "revision" INTEGER NOT NULL DEFAULT 1
);
