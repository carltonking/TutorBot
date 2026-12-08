import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import type { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import type { AdapterContext, ComputerRef, PageBrowserCommand } from "@rakazo/adapter-kit";
import { SandboxUnavailableError } from "@rakazo/adapter-kit";
import { COMPUTER_CACHE_ENV } from "@rakazo/core/node/desktop-runtime";
import { getLogger } from "@rakazo/logging";
import type { RawExecEvent } from "../../../computers/sandbox/exec-computer.js";
import {
  RawExecChannel,
  COMPUTER_IMAGE_WORKSPACE as WORKSPACE,
} from "../../../computers/sandbox/exec-computer.js";
import {
  DESKTOP_PORT_START,
  ImageComputerSandbox,
  READY_PORT,
} from "../../../computers/sandbox/image-computer-sandbox.js";
import { sandboxNotFoundError } from "../../../computers/sandbox/sandbox-errors.js";

const DEFAULT_COMPUTER_IMAGE = "ghcr.io/carltonking/tutorbot/computer:edge";
const DEFAULT_CPUS = "2";
const DEFAULT_MEMORY = "2g";
const DEFAULT_READY_TIMEOUT_MS = 120_000;
const CLI_TIMEOUT_MS = 60_000;
// The first computer downloads the image (about 600 MB compressed).
const CREATE_TIMEOUT_MS = 15 * 60_000;
const IMAGE_USER = "1000";
const IMAGE_COMMAND = ["/usr/bin/env", "-u", "LD_PRELOAD", "/usr/local/bin/rakazo-computer"];
const BOT_ID_LABEL = "rakazo.bot-id";
const KIND = "local-vm";

export interface AppleContainerSandboxOptions {
  /** The `container` CLI. The desktop app points this at its bundled copy. */
  cli?: string;
  computerImage?: string;
  cpus?: string;
  memory?: string;
  readyTimeoutMs?: number;
}

interface ContainerRecord {
  configuration?: {
    id?: string;
    labels?: Record<string, string>;
    publishedPorts?: { containerPort?: number; hostAddress?: string; hostPort?: number }[];
  };
  status?: {
    state?: string;
    networks?: { ipv4Address?: string; ipv4Gateway?: string; network?: string }[];
  };
}

/** Address ranges a VM never reaches: "this" network, loopback, CGNAT (Tailscale), link-local, special and multicast. */
const ALWAYS_BLOCKED =
  "0.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 192.0.0.0/24, 198.18.0.0/15, 224.0.0.0/3";
/** Private ranges, where a school or office keeps websites its own DNS points at (NYU's sign-in on campus Wi-Fi). */
const PRIVATE_RANGES = "10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16";
/** Where Apple's `container` puts its VM networks, Postgres included. */
const CONTAINER_NETWORKS = "192.168.64.0/18";

/** The Mac's own IPv4 subnets (its Wi-Fi and container networks), as network/prefix. */
export function macSubnets(): string[] {
  const subnets = new Set<string>();
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal || !address.cidr) continue;
      const prefix = Number(address.cidr.split("/")[1]);
      if (!(prefix >= 8 && prefix <= 32)) continue;
      const ip = address.address.split(".").reduce((n, part) => n * 256 + Number(part), 0);
      const network = prefix === 32 ? ip : ip - (ip % 2 ** (32 - prefix));
      const dotted = [24, 16, 8, 0]
        .map((shift) => Math.floor(network / 2 ** shift) % 256)
        .join(".");
      subnets.add(`${dotted}/${prefix}`);
    }
  }
  return [...subnets];
}

/**
 * The VM's own firewall. Out: the public IPv4 internet, DNS on the gateway, and secure web pages
 * (HTTPS, port 443) on other private networks, such as a campus sign-in server its DNS points at;
 * nothing else to the Mac, its own Wi-Fi and container subnets, link-local, CGNAT or multicast,
 * and no IPv6 beyond neighbour discovery, since global IPv6 addresses would reach the Mac and the
 * LAN directly. In: only the host to the screen ports.
 */
export function localVmFirewall(gateway: string, ownSubnets: string[] = macSubnets()): string {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(gateway)) throw new Error(`invalid VM gateway ${gateway}`);
  for (const subnet of ownSubnets) {
    if (!/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(subnet))
      throw new Error(`invalid subnet ${subnet}`);
  }
  const blockedLocal = [CONTAINER_NETWORKS, ...ownSubnets].join(", ");
  return `add table inet rakazo
delete table inet rakazo
table inet rakazo {
  chain output {
    type filter hook output priority filter; policy accept;
    oif "lo" accept
    ct state established,related accept
    ip daddr ${gateway} meta l4proto { tcp, udp } th dport 53 accept
    ip daddr ${gateway} reject
    ip daddr { ${ALWAYS_BLOCKED} } reject
    ip daddr { ${blockedLocal} } reject
    ip daddr { ${PRIVATE_RANGES} } tcp dport 443 accept
    ip daddr { ${PRIVATE_RANGES} } reject
    icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-solicit } accept
    meta nfproto ipv6 reject
  }
  chain input {
    type filter hook input priority filter; policy drop;
    iif "lo" accept
    ct state established,related accept
    ip saddr ${gateway} tcp dport { ${READY_PORT}, ${DESKTOP_PORT_START} } accept
    icmpv6 type { nd-neighbor-solicit, nd-neighbor-advert, nd-router-advert } accept
  }
}
`;
}

/**
 * Each computer is one lightweight Linux VM started from the published computer image by
 * Apple's `container` runtime (Virtualization.framework), on a network of its own so computers
 * cannot reach each other. No Docker, supervisor or socket is involved; the API, worker and web
 * reach the screen gateway on the VM's address, as with Incus.
 */
export class AppleContainerSandboxProvider extends ImageComputerSandbox {
  private readonly cli: string;
  private readonly computerImage: string;
  private readonly cpus: string;
  private readonly memory: string;
  private readonly readyTimeoutMs: number;

  constructor(options: AppleContainerSandboxOptions = {}) {
    super(KIND, "VM");
    this.cli = options.cli?.trim() || "container";
    this.computerImage = options.computerImage?.trim() || DEFAULT_COMPUTER_IMAGE;
    this.cpus = options.cpus?.trim() || DEFAULT_CPUS;
    this.memory = options.memory?.trim() || DEFAULT_MEMORY;
    this.readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  }

  async provision(
    request: {
      botId: string;
      homePath: string;
      providerRef?: string;
      providerKind?: ComputerRef["kind"];
    },
    context: AdapterContext,
  ): Promise<ComputerRef> {
    const { signal } = context;
    signal.throwIfAborted();
    if (request.providerKind === KIND && request.providerRef) {
      const name = request.providerRef;
      const existing = await this.inspect(name, signal);
      if (existing) this.assertOwner(existing, name, request.botId);
      if (existing?.status?.state === "running") {
        try {
          await this.lockDown(name, signal);
        } catch (error) {
          await this.remove(name).catch(() => {});
          throw error;
        }
        await this.waitForReady(name, request.botId, context);
        return { id: name, botId: request.botId, kind: KIND, providerRef: name, fresh: false };
      }
      if (existing) await this.remove(name).catch(() => {});
    }
    await this.removeOrphans(request.botId, request.providerRef, signal);
    const name = `rakazo-${randomUUID()}`;
    try {
      await this.cliRun(["network", "create", name], signal);
      await this.cliRun(this.runArgs(name, request.botId, await freeLoopbackPort()), signal, {
        timeoutMs: CREATE_TIMEOUT_MS,
      });
      await this.lockDown(name, signal);
      await this.waitForReady(name, request.botId, context);
    } catch (error) {
      await this.remove(name).catch(() => {});
      throw error;
    }
    return { id: name, botId: request.botId, kind: KIND, providerRef: name, fresh: true };
  }

  /**
   * The `container run` argv: a VM of its own on its own network, running as the image user.
   * The screen port is also forwarded to the Mac's loopback: macOS Local Network privacy can block
   * the app from the VM's own address, never from loopback.
   */
  runArgs(name: string, botId: string, screenHostPort?: number): string[] {
    const environment = { ...COMPUTER_CACHE_ENV, VNC_RESOLUTION: "1280x800" };
    return [
      "run",
      "--detach",
      "--name",
      name,
      "--network",
      name,
      "--label",
      `${BOT_ID_LABEL}=${botId}`,
      ...(screenHostPort ? ["--publish", `127.0.0.1:${screenHostPort}:${DESKTOP_PORT_START}`] : []),
      "--cpus",
      this.cpus,
      "--memory",
      this.memory,
      "--shm-size",
      "1g",
      "--uid",
      IMAGE_USER,
      "--gid",
      IMAGE_USER,
      "--cap-drop",
      "ALL",
      // Only root execs get it, to load the firewall; uid 1000 runs with no new privileges.
      "--cap-add",
      "CAP_NET_ADMIN",
      ...Object.entries(environment).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
      "--entrypoint",
      "setpriv",
      this.computerImage,
      "--no-new-privs",
      "--",
      ...IMAGE_COMMAND,
    ];
  }

  async isRunning(computer: ComputerRef, context: AdapterContext): Promise<boolean> {
    if (computer.kind !== KIND) return false;
    return (
      (await this.inspect(containerName(computer), context.signal))?.status?.state === "running"
    );
  }

  /** Computers are removed when they stop; the saved workspace is the persistence. */
  async stop(computer: ComputerRef): Promise<void> {
    await this.removeOwned(containerName(computer), computer.botId);
  }

  async destroy(computer: ComputerRef): Promise<void> {
    await this.removeOwned(containerName(computer), computer.botId);
  }

  private async removeOwned(name: string, botId: string) {
    const existing = await this.inspect(name, AbortSignal.timeout(CLI_TIMEOUT_MS));
    if (existing) this.assertOwner(existing, name, botId);
    await this.remove(name);
  }

  private async removeOrphans(botId: string, keep: string | undefined, signal: AbortSignal) {
    let records: ContainerRecord[];
    try {
      records = JSON.parse(
        (await this.cliRun(["ls", "--all", "--format", "json"], signal)).stdout || "[]",
      );
    } catch (error) {
      signal.throwIfAborted();
      getLogger().warn("list VM computers left by earlier starts", { error });
      return;
    }
    for (const record of records) {
      const id = record.configuration?.id;
      if (!id || id === keep || record.configuration?.labels?.[BOT_ID_LABEL] !== botId) continue;
      await this.remove(id).catch((error) =>
        getLogger().warn("remove VM computer left by an earlier start", { error }),
      );
    }
  }

  /** Removes the VM and its network; either may already be gone. */
  private async remove(name: string) {
    try {
      await this.cliRun(["rm", "--force", name], AbortSignal.timeout(CLI_TIMEOUT_MS), {
        allowFailure: true,
      });
    } finally {
      await this.cliRun(["network", "rm", name], AbortSignal.timeout(CLI_TIMEOUT_MS), {
        allowFailure: true,
      });
    }
  }

  /** Loads the firewall as root and checks it is in place; the caller removes the VM on failure. */
  private async lockDown(name: string, signal: AbortSignal) {
    const gateway = (await this.inspect(name, signal))?.status?.networks?.[0]?.ipv4Gateway;
    if (!gateway) throw new Error(`VM computer ${name} has no network gateway`);
    // Root here has no CAP_DAC_OVERRIDE, so it cannot enter the image's home folder, its default workdir.
    const asRoot = async (args: string[], input?: string) => {
      const result = await this.cliRun(
        ["exec", "--uid", "0", "--gid", "0", "--workdir", "/", ...args],
        signal,
        {
          allowFailure: true,
          input,
        },
      );
      if (result.code !== 0) {
        throw new Error(
          `VM computer ${name} could not lock down its network; local-vm needs a computer image with nft: ${result.stderr.trim() || `exit ${result.code}`}`,
        );
      }
    };
    await asRoot(["--interactive", name, "nft", "-f", "-"], localVmFirewall(gateway));
    await asRoot([name, "nft", "list", "table", "inet", "rakazo"]);
  }

  private assertOwner(record: ContainerRecord, name: string, botId: string) {
    if (record.configuration?.labels?.[BOT_ID_LABEL] !== botId) {
      throw new Error(`VM computer ${name} belongs to another bot`);
    }
  }

  private async waitForReady(name: string, botId: string, context: AdapterContext) {
    const deadline = Date.now() + this.readyTimeoutMs;
    const computer: ComputerRef = { id: name, botId, kind: KIND, providerRef: name };
    while (true) {
      if (await this.screenGatewayUp(computer, context)) return;
      if (Date.now() >= deadline) {
        throw new SandboxUnavailableError({
          cause: new Error(
            `VM computer ${name} did not become ready within ${this.readyTimeoutMs} ms`,
          ),
        });
      }
      await sleep(500, undefined, { signal: context.signal });
    }
  }

  private async inspect(name: string, signal: AbortSignal): Promise<ContainerRecord | undefined> {
    const result = await this.cliRun(["inspect", name], signal, { allowFailure: true });
    if (result.code !== 0) {
      if (/not found/i.test(result.stderr)) return undefined;
      throw new Error(`container inspect failed: ${result.stderr.trim() || `exit ${result.code}`}`);
    }
    return (JSON.parse(result.stdout || "[]") as ContainerRecord[])[0];
  }

  protected async relayBindHost() {
    return "0.0.0.0";
  }

  /** The image's page browser, so bots read pages (and the assignment sync reads lists) directly. */
  async pageBrowser(computer: ComputerRef, request: PageBrowserCommand, context: AdapterContext) {
    return this.desktops.pageBrowser(computer, request, context);
  }

  protected override async screenEndpoint(
    computer: ComputerRef,
    port: number,
    context: AdapterContext,
  ) {
    const record = await this.inspect(containerName(computer), context.signal);
    const forwarded = record?.configuration?.publishedPorts?.find(
      (published) => published.containerPort === port && published.hostAddress === "127.0.0.1",
    );
    if (forwarded?.hostPort) return { host: "127.0.0.1", port: forwarded.hostPort };
    // A VM started before forwarding existed is reached on its own address.
    return super.screenEndpoint(computer, port, context);
  }

  protected async screenAddress(computer: ComputerRef, { signal }: AdapterContext) {
    const name = containerName(computer);
    const record = await this.inspect(name, signal);
    if (!record) throw sandboxNotFoundError(`VM computer ${name} no longer exists`);
    const address = record.status?.networks?.[0]?.ipv4Address?.split("/")[0];
    if (!address) throw new Error("VM computer has no network address");
    return address;
  }

  /** Runs the CLI to completion. A non-zero exit throws unless `allowFailure`. */
  private cliRun(
    args: string[],
    signal: AbortSignal,
    {
      timeoutMs = CLI_TIMEOUT_MS,
      allowFailure = false,
      input,
    }: { timeoutMs?: number; allowFailure?: boolean; input?: string } = {},
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.cli, args, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.once("error", reject);
      child.once("close", (code) => {
        const result = { code: code ?? 1, stdout, stderr };
        if (result.code !== 0 && !allowFailure) {
          reject(new Error(`container ${args[0]} failed: ${stderr.trim() || `exit ${code}`}`));
        } else resolve(result);
      });
    });
  }

  protected async *execRaw(
    computer: ComputerRef,
    command: string[],
    signal: AbortSignal,
    timeoutMs: number,
    stdin?: Readable,
    tty = false,
  ): AsyncIterable<RawExecEvent> {
    const child = spawn(
      this.cli,
      [
        "exec",
        "--interactive",
        ...(tty ? ["--tty"] : []),
        "--uid",
        IMAGE_USER,
        "--gid",
        IMAGE_USER,
        "--workdir",
        WORKSPACE,
        containerName(computer),
        "setpriv",
        "--no-new-privs",
        "--",
        ...command,
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const name = containerName(computer);
    const channel = new RawExecChannel(signal, timeoutMs, () => child.kill("SIGTERM"));
    // Enough of stderr to tell the CLI's own refusal from the command's output.
    let stderrHead = "";
    child.stdout.on("data", (data: Buffer) => channel.push({ type: "stdout", data }));
    child.stderr.on("data", (data: Buffer) => {
      if (stderrHead.length < 2048) stderrHead += data.toString();
      channel.push({ type: "stderr", data });
    });
    child.once("error", (error) => channel.stop(127, `${error.message}\n`));
    child.once("close", (code) => {
      // A VM stops when the Mac or the stack restarts; callers replace a gone computer.
      if (code !== 0 && vmNotRunning(stderrHead, name)) {
        channel.fail(sandboxNotFoundError(`VM computer ${name} is not running`));
      } else {
        channel.finish(code ?? 1);
      }
    });
    child.stdin.on("error", () => {});
    if (stdin) stdin.pipe(child.stdin);
    else child.stdin.end();
    try {
      yield* channel.drain();
      if (channel.failure) throw channel.failure;
    } finally {
      channel.close();
      stdin?.unpipe(child.stdin);
      if (child.exitCode === null) child.kill("SIGTERM");
    }
  }
}

/** The `container exec` refusal for a VM that is stopped or was removed. */
function vmNotRunning(stderr: string, name: string): boolean {
  const first = stderr.trimStart().split("\n", 1)[0] ?? "";
  return (
    first.startsWith("Error: ") &&
    (first.endsWith(`container ${name} is not running`) ||
      first.endsWith(`container ${name} not found`))
  );
}

function containerName(computer: ComputerRef): string {
  return computer.providerRef || computer.id;
}

/** A loopback port free right now, for the VM's forwarded screen. */
function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("no free loopback port")),
      );
    });
  });
}
