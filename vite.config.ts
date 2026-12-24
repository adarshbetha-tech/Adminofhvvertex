import { defineConfig as lovableDefineConfig } from "@lovable.dev/vite-tanstack-config";
import { handleViteMiddleware } from "./src/server/ordersApi";
import { verifyAdminDatabaseStartup } from "./src/server/db/startupCheck";

export default async (env: any) => {
  const configFn = lovableDefineConfig({
    vite: {
      resolve: {
        tsconfigPaths: true,
      },
      plugins: [
        {
          name: "admin-api-dev",
          configureServer(server) {
            void verifyAdminDatabaseStartup({ logOnly: true });
            server.middlewares.use((req, res, next) => {
              if (handleViteMiddleware(req, res)) {
                return;
              }
              next();
            });
          },
        },
      ],
      server: {
        port: 3001,
        allowedHosts: true,
      },
    },
    tanstackStart: {
      server: { entry: "server" },
    },
    nitro: {
      preset: process.env["NITRO_PRESET"] || "node-server",
    },
  });

  const config = await configFn(env);

  if (Array.isArray(config.plugins)) {
    config.plugins = config.plugins.filter((p: any) => {
      const name = p && typeof p === "object" ? p.name : "";
      return name !== "vite-tsconfig-paths";
    });
  }

  return config;
};
