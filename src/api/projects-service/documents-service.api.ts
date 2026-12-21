/**
 * Project documents on the agent-server: artifact versions, comments on
 * Markdown artifacts, and channels that group artifacts across projects.
 *
 * The Markdown file on the server is the document; Canvas only parses it for
 * display. Comments sit beside it and point into it by quoting rendered text.
 * Every write member may comment, reply, resolve, reopen and file artifacts;
 * read members see all of it and change nothing.
 * TODO: use the typed `ProjectsClient` once an SDK release has these routes.
 */
import { AgentServerClient } from "@openhands/typescript-client/clients";
import { getAgentServerClientOptions } from "../agent-server-client-options";
import { projectIdKey, type ProjectArtifact } from "./projects-service.api";
import { artifactMediaType } from "#/utils/project-artifact-kind";

export type DocumentArtifact = ProjectArtifact;

export interface CommentAnchor {
  /** Rendered text, without Markdown markers. */
  quote: string;
  prefix: string;
  suffix: string;
}

export interface ArtifactComment {
  id: string;
  parent_id: string | null;
  version: number;
  anchor: CommentAnchor | null;
  body: string;
  by: string | null;
  by_name: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  resolved_by_name: string | null;
}

export interface ArtifactThread extends ArtifactComment {
  replies: ArtifactComment[];
  /** The server could not find the quote in the current version. */
  outdated: boolean;
}

export interface ArtifactCommentsResponse {
  artifact: DocumentArtifact;
  threads: ArtifactThread[];
}

export interface Channel {
  name: string;
  artifact_count: number;
}

export type ChannelArtifact = DocumentArtifact & {
  project_id: string;
  project_name: string;
  project_archived_at: string | null;
};

/**
 * The version an upload named `name` replaces, from the project's list, or
 * `undefined` for a new artifact.
 */
export const currentVersion = (
  artifacts: ProjectArtifact[] | undefined,
  name: string,
): number | undefined => {
  const found = artifacts?.find((a) => a.name === name);
  return found ? (found.version ?? 1) : undefined;
};

const artifactPath = (projectId: string, name: string) =>
  `/api/projects/${encodeURIComponent(projectIdKey(projectId))}/artifacts/${encodeURIComponent(name)}`;

async function withServer<T>(
  call: (server: AgentServerClient) => Promise<T>,
): Promise<T> {
  const server = new AgentServerClient(getAgentServerClientOptions());
  try {
    return await call(server);
  } finally {
    server.close();
  }
}

class DocumentsService {
  /**
   * Upload a file as a new artifact, or as the next version of one: then
   * `baseVersion` is the version it replaces, and the server refuses the
   * upload (409) when someone saved meanwhile.
   */
  static uploadArtifact(
    projectId: string,
    file: File,
    baseVersion?: number,
  ): Promise<DocumentArtifact> {
    const body = new FormData();
    body.append("file", file, file.name);
    if (baseVersion !== undefined) {
      body.append("base_version", String(baseVersion));
    }
    return withServer((server) =>
      server.post<DocumentArtifact>(
        `/api/projects/${encodeURIComponent(projectIdKey(projectId))}/artifacts`,
        body,
      ),
    );
  }

  /** Every version, newest first; the first is the current one. */
  static async listVersions(
    projectId: string,
    name: string,
  ): Promise<DocumentArtifact[]> {
    const { versions } = await withServer((server) =>
      server.get<{ versions: DocumentArtifact[] }>(
        `${artifactPath(projectId, name)}/versions`,
      ),
    );
    return versions;
  }

  static readVersionText(
    projectId: string,
    name: string,
    version: number,
  ): Promise<string> {
    return withServer((server) =>
      server.get<string>(
        `${artifactPath(projectId, name)}/versions/${version}`,
        {
          responseType: "text",
        },
      ),
    );
  }

  static async readVersionBlob(
    projectId: string,
    name: string,
    version: number,
  ): Promise<Blob> {
    const blob = await withServer((server) =>
      server.get<Blob>(`${artifactPath(projectId, name)}/versions/${version}`, {
        responseType: "blob",
      }),
    );
    return new Blob([blob], { type: artifactMediaType(name) });
  }

  /** The current version's record and every thread, resolved ones too. */
  static listComments(
    projectId: string,
    name: string,
  ): Promise<ArtifactCommentsResponse> {
    return withServer((server) =>
      server.get<ArtifactCommentsResponse>(
        `${artifactPath(projectId, name)}/comments`,
      ),
    );
  }

  static addComment(
    projectId: string,
    name: string,
    input: {
      body: string;
      version?: number;
      anchor?: CommentAnchor | null;
      parent_id?: string;
    },
  ): Promise<ArtifactComment> {
    return withServer((server) =>
      server.post<ArtifactComment>(
        `${artifactPath(projectId, name)}/comments`,
        input,
      ),
    );
  }

  static setThreadResolved(
    projectId: string,
    name: string,
    commentId: string,
    resolved: boolean,
  ): Promise<ArtifactComment> {
    return withServer((server) =>
      server.post<ArtifactComment>(
        `${artifactPath(projectId, name)}/comments/${encodeURIComponent(commentId)}/${resolved ? "resolve" : "reopen"}`,
      ),
    );
  }

  /** File an artifact in a channel, or take it out (`null`). */
  static setChannel(
    projectId: string,
    name: string,
    channel: string | null,
  ): Promise<DocumentArtifact> {
    return withServer((server) =>
      server.put<DocumentArtifact>(`${artifactPath(projectId, name)}/channel`, {
        channel,
      }),
    );
  }

  static async listChannels(): Promise<Channel[]> {
    const { channels } = await withServer((server) =>
      server.get<{ channels: Channel[] }>("/api/channels"),
    );
    return channels;
  }

  static createChannel(name: string): Promise<Channel> {
    return withServer((server) =>
      server.post<Channel>("/api/channels", { name }),
    );
  }

  static async deleteChannel(name: string): Promise<void> {
    await withServer((server) =>
      server.delete(`/api/channels/${encodeURIComponent(name)}`),
    );
  }

  static listChannelArtifacts(
    name: string,
  ): Promise<{ channel: string; artifacts: ChannelArtifact[] }> {
    return withServer((server) =>
      server.get<{ channel: string; artifacts: ChannelArtifact[] }>(
        `/api/channels/${encodeURIComponent(name)}/artifacts`,
      ),
    );
  }
}

export default DocumentsService;
