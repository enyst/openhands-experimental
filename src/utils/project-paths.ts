import { projectIdKey } from "#/api/projects-service/projects-service.api";

export const PROJECTS_PATH = "/projects";

/** A project's page; ids are written in their plain hex form. */
export const projectPath = (projectId: string) =>
  `${PROJECTS_PATH}/${encodeURIComponent(projectIdKey(projectId))}`;

/** A project file's own page: its viewer, versions, channel and comments. */
export const projectFilePath = (projectId: string, name: string) =>
  `${projectPath(projectId)}/files/${encodeURIComponent(name)}`;

export const CHANNELS_PATH = "/channels";

/** A channel's page: the files filed in it, from every project. */
export const channelPath = (name: string) =>
  `${CHANNELS_PATH}/${encodeURIComponent(name)}`;
