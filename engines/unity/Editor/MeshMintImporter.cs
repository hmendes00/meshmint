// MeshMint import step for Unity (works with glTFast or UnityGLTF as the .glb importer).
//
// Copy this file once into any Editor folder of your project. When a .glb that
// MeshMint wrote is imported, this saves <name>_MeshMint.prefab next to it: a
// prefab variant of the imported model with
//  - a BoxCollider on each MeshMint collider node (extras.meshmint.kind "collider"), and
//  - a LODGroup on the root when the file holds <asset>_LOD<n> levels (kind "lod"),
//    using the screen heights MeshMint computed for a 60 degree field of view.
// The model the importer made is left as it is. Re-importing the .glb rebuilds the
// prefab, so put your own edits in a variant of it. See examples/ENGINES.md.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;

namespace MeshMint.Editor
{
    public class MeshMintImporter : AssetPostprocessor
    {
        // The parts of the glTF JSON this step reads. JsonUtility skips everything else.
        [Serializable] class Gltf { public Node[] nodes; }
        [Serializable] class Node { public string name; public Extras extras; }
        [Serializable] class Extras { public Info meshmint; }
        [Serializable] class Info { public string kind; public float[] size; public int level; public float screenRelativeHeight; }

        static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
        {
            foreach (var path in imported)
            {
                if (!path.EndsWith(".glb", StringComparison.OrdinalIgnoreCase)) continue;
                var gltf = ReadJson(path);
                if (gltf == null || gltf.nodes == null) continue;
                var marked = Array.FindAll(gltf.nodes, n => n.extras != null && n.extras.meshmint != null && !string.IsNullOrEmpty(n.extras.meshmint.kind));
                if (marked.Length == 0) continue;
                var model = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (model == null) continue;
                var instance = (GameObject)PrefabUtility.InstantiatePrefab(model);
                try
                {
                    Apply(instance, marked, path);
                    PrefabUtility.SaveAsPrefabAsset(instance, Path.ChangeExtension(path, null) + "_MeshMint.prefab");
                }
                finally
                {
                    UnityEngine.Object.DestroyImmediate(instance);
                }
            }
        }

        static Gltf ReadJson(string path)
        {
            var bytes = File.ReadAllBytes(path);
            // A GLB starts with "glTF", and its first chunk is the JSON.
            if (bytes.Length < 20 || BitConverter.ToUInt32(bytes, 0) != 0x46546C67 || BitConverter.ToUInt32(bytes, 16) != 0x4E4F534A) return null;
            var length = (int)BitConverter.ToUInt32(bytes, 12);
            if (length <= 0 || 20 + length > bytes.Length) return null;
            return JsonUtility.FromJson<Gltf>(Encoding.UTF8.GetString(bytes, 20, length));
        }

        static void Apply(GameObject root, Node[] marked, string path)
        {
            var levels = new List<KeyValuePair<Info, Transform>>();
            foreach (var node in marked)
            {
                var info = node.extras.meshmint;
                if (info.kind != "collider" && info.kind != "lod") continue;
                var target = Find(root.transform, node.name);
                if (target == null)
                {
                    Debug.LogWarning("MeshMint: " + path + " has no object named " + node.name + ".");
                    continue;
                }
                if (info.kind == "lod")
                {
                    levels.Add(new KeyValuePair<Info, Transform>(info, target));
                }
                else if (info.size != null && info.size.Length == 3)
                {
                    // MeshMint colliders are boxes centered on their node. Without a Rigidbody they are static.
                    var box = target.GetComponent<BoxCollider>();
                    if (box == null) box = target.gameObject.AddComponent<BoxCollider>();
                    box.center = Vector3.zero;
                    box.size = new Vector3(info.size[0], info.size[1], info.size[2]);
                }
            }
            if (levels.Count == 0) return;
            levels.Sort((a, b) => a.Key.level.CompareTo(b.Key.level));
            var lods = new LOD[levels.Count];
            for (var i = 0; i < levels.Count; i++)
                lods[i] = new LOD(levels[i].Key.screenRelativeHeight, levels[i].Value.GetComponentsInChildren<Renderer>(true));
            var group = root.GetComponent<LODGroup>();
            if (group == null) group = root.AddComponent<LODGroup>();
            group.SetLODs(lods);
            group.RecalculateBounds();
        }

        static Transform Find(Transform at, string name)
        {
            if (at.name == name) return at;
            foreach (Transform child in at)
            {
                var hit = Find(child, name);
                if (hit != null) return hit;
            }
            return null;
        }
    }
}
