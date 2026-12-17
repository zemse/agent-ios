import { spawn, type ChildProcess } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { withXcodeHint } from "./xcode-errors.js";

// Log file for WDA build output
export const getWDALogPath = (): string => {
  return `/tmp/agent-ios-wda.log`;
};

// Default WDA path
const getWDAPath = (): string => {
  return process.env.WDA_PATH || path.join(os.homedir(), "WebDriverAgent");
};

// Default WDA port
const getWDAPort = (): number => {
  return parseInt(process.env.WDA_PORT || "8100", 10);
};

export class WDAManager {
  private process: ChildProcess | null = null;
  private udid: string;
  private port: number;
  private wdaPath: string;
  private isDevice: boolean;
  private _baseUrl: string;

  constructor(udid: string, isDevice: boolean = false, port: number = getWDAPort()) {
    this.udid = udid;
    this.isDevice = isDevice;
    this.port = port;
    this.wdaPath = getWDAPath();
    this._baseUrl = `http://localhost:${port}`;
  }

  get baseUrl(): string {
    return this._baseUrl;
  }

  // Check if WDA project exists
  private checkWDAExists(): void {
    const projectPath = path.join(this.wdaPath, "WebDriverAgent.xcodeproj");
    if (!fs.existsSync(projectPath)) {
      throw new Error(
        `WebDriverAgent not found at ${this.wdaPath}. ` +
          `Clone it with: git clone https://github.com/appium/WebDriverAgent.git ${this.wdaPath} ` +
          `or set WDA_PATH environment variable.`
      );
    }
  }

  // Start WDA process
  async start(): Promise<void> {
    if (this.process) {
      throw new Error("WDA is already running");
    }

    this.checkWDAExists();

    const logPath = getWDALogPath();
    // Clear previous log
    fs.writeFileSync(logPath, `[${new Date().toISOString()}] Starting WDA build...\n`);

    return new Promise((resolve, reject) => {
      // Build and run WDA
      const args = [
        "-project",
        path.join(this.wdaPath, "WebDriverAgent.xcodeproj"),
        "-scheme",
        "WebDriverAgentRunner",
        "-destination",
        this.isDevice
          ? `platform=iOS,id=${this.udid}`
          : `platform=iOS Simulator,id=${this.udid}`,
        "-derivedDataPath",
        path.join(this.wdaPath, "DerivedData"),
        ...(this.isDevice
          ? [
              "-allowProvisioningUpdates",
              `DEVELOPMENT_TEAM=${process.env.WDA_TEAM_ID || process.env.DEVELOPMENT_TEAM || ""}`,
              "CODE_SIGN_IDENTITY=Apple Development",
              "CODE_SIGNING_ALLOWED=YES",
            ]
          : []),
        "test",
      ];

      this.process = spawn("xcodebuild", args, {
        cwd: this.wdaPath,
        env: {
          ...process.env,
          USE_PORT: this.port.toString(),
        },
      });

      let output = "";
      let resolved = false;
      const logStream = fs.createWriteStream(logPath, { flags: "a" });

      const onData = (data: Buffer) => {
        const text = data.toString();
        output += text;
        logStream.write(text);

        // WDA prints "ServerURLHere->http://...:<-ServerURLHere" when ready
        const urlMatch = text.match(/ServerURLHere->(https?:\/\/[^<]+)<-ServerURLHere/);
        if (urlMatch) {
          if (!resolved) {
            resolved = true;
            // Use the actual URL from WDA (important for physical devices on LAN)
            this._baseUrl = urlMatch[1];
            logStream.write(`\n[${new Date().toISOString()}] WDA is ready at ${this._baseUrl}!\n`);
            resolve();
          }
        } else if (text.includes(`http://[::1]:${this.port}`)) {
          if (!resolved) {
            resolved = true;
            logStream.write(`\n[${new Date().toISOString()}] WDA is ready!\n`);
            resolve();
          }
        }
      };

      this.process.stdout?.on("data", onData);
      this.process.stderr?.on("data", onData);

      this.process.on("error", (err) => {
        if (!resolved) {
          resolved = true;
          reject(new Error(withXcodeHint(`Failed to start WDA: ${err.message}`)));
        }
      });

      this.process.on("close", (code) => {
        this.process = null;
        if (!resolved) {
          resolved = true;
          // Extract relevant error info from output
          const errorLines = output
            .split("\n")
            .filter((line) => line.includes("error:") || line.includes("Error:"))
            .slice(-5)
            .join("\n");
          reject(
            new Error(
              withXcodeHint(
                `WDA process exited with code ${code}. ${errorLines || "Check Xcode setup."}`,
                `${errorLines}\n${output.split("\n").slice(-20).join("\n")}`,
              )
            )
          );
        }
      });

      // Timeout after 120 seconds (WDA build can take a while)
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          this.stop();
          reject(new Error("WDA startup timed out after 120s. Check Xcode and simulator."));
        }
      }, 120000);
    });
  }

  // Stop WDA process
  async stop(): Promise<void> {
    if (this.process) {
      this.process.kill("SIGTERM");

      // Wait for process to exit
      await new Promise<void>((resolve) => {
        if (!this.process) {
          resolve();
          return;
        }

        const timeout = setTimeout(() => {
          this.process?.kill("SIGKILL");
          resolve();
        }, 5000);

        this.process.on("close", () => {
          clearTimeout(timeout);
          resolve();
        });
      });

      this.process = null;
    }
  }

  // Check if WDA is running and responsive
  async isRunning(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/status`, {
        signal: AbortSignal.timeout(2000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  // Wait for WDA to be ready
  async waitForReady(timeout: number = 60000): Promise<void> {
    const startTime = Date.now();
    const pollInterval = 1000;

    while (Date.now() - startTime < timeout) {
      if (await this.isRunning()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    throw new Error(`WDA did not become ready within ${timeout / 1000}s`);
  }
}
