import * as folderService from '../services/folder.service.js';

export async function list(req, res) {
  res.json(await folderService.listFolders(req.user));
}

export async function create(req, res) {
  res.status(201).json({ folder: await folderService.createFolder(req.user, req.body) });
}

export async function update(req, res) {
  res.json({ folder: await folderService.updateFolder(req.user, req.params.folderId, req.body) });
}

export async function remove(req, res) {
  res.json(await folderService.deleteFolder(req.user, req.params.folderId));
}
