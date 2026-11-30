import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import director


class TestDirectorPipeline(unittest.TestCase):
    def test_seed_demo_style_greenscreen_timeline_revise_render_preset(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            dirs = director.ensure_workspace_dirs(root)
            for k in ("raw", "references", "memes", "sfx", "exports", "presets"):
                self.assertTrue(dirs[k].is_dir())

            seeded = director.seed_demo_workspace(root)
            self.assertEqual(seeded["raw"], ["demo_creator_take.mp4"])
            self.assertTrue((root / "STYLE.md").is_file())
            self.assertTrue((root / "assets_manifest.json").is_file())

            manifest = json.loads((root / "assets_manifest.json").read_text(encoding="utf-8"))
            gs_items = [m for m in manifest["memes"] if "greenscreen" in m["filename"]]
            self.assertEqual(len(gs_items), 1)
            self.assertTrue(gs_items[0]["chromakey"], "Green screen image should auto-detect chromakey=True")
            self.assertGreaterEqual(gs_items[0]["green_ratio"], 0.35)
            self.assertEqual(len(manifest["sfx"]), 2)

            proj_dir = dirs["exports"] / "demo_proj"
            timeline = director.build_timeline(
                dirs["raw"] / "demo_creator_take.mp4",
                prompt='Make this hype 60fps edit with hook "WHY HE FROZE MID RUN" and memes',
                project_dir=proj_dir,
                style_path=root / "STYLE.md",
                manifest_path=root / "assets_manifest.json",
                fps=60,
            )
            self.assertEqual(timeline["fps"], 60)
            self.assertEqual(timeline["hook"]["title"], "WHY HE FROZE MID RUN")
            # Middle silence pocket (2.2s..3.4s) should strip >= 0.4s of dead air
            self.assertGreaterEqual(timeline["stats"]["dead_air_removed_s"], 0.4)
            self.assertGreaterEqual(len(timeline["cuts"]), 2)
            self.assertTrue((proj_dir / "timeline.json").is_file())
            self.assertTrue((proj_dir / "captions.ass").is_file())
            self.assertTrue((proj_dir / "remotion_spec.json").is_file())
            self.assertGreaterEqual(len(timeline["preview_frames"]), 3)
            for fr in timeline["preview_frames"]:
                self.assertTrue((proj_dir / "frames" / fr["filename"]).is_file())

            # Subject-safe overlay placement must not overlap center face zone horizontally
            ov = timeline["overlays"][0]
            self.assertIn(ov["zone"], ("top-right", "top-left", "bottom-left"))
            self.assertTrue(ov["chromakey"])

            # Layer-specific revision via natural-language prompt
            revised = director.revise_timeline(
                proj_dir / "timeline.json",
                "Make captions cyan, boost contrast, move meme to bottom-left, music -18db",
                manifest_path=root / "assets_manifest.json",
            )
            self.assertEqual(revised["captions"]["accent_color"], "#00F0FF")
            self.assertGreater(revised["color_grade"]["contrast"], 1.08)
            self.assertEqual(revised["overlays"][0]["zone"], "bottom-left")
            self.assertEqual(revised["audio"]["music_db"], -18.0)
            self.assertEqual(len(revised["revisions"]), 2)

            # Render final 60fps vertical MP4
            out_mp4 = dirs["exports"] / "demo_final_60fps.mp4"
            rendered = director.render_export(
                proj_dir / "timeline.json",
                output_mp4=out_mp4,
                fps=60,
                gpu_policy="prefer_gpu",
            )
            self.assertTrue(out_mp4.is_file())
            self.assertGreater(rendered["size_bytes"], 10_000)
            info = director.probe_media(out_mp4)
            self.assertEqual(info["width"], 1080)
            self.assertEqual(info["height"], 1920)
            self.assertAlmostEqual(info["fps"], 60.0, delta=1.0)

            # Save reusable one-command preset
            saved = director.save_preset(proj_dir, "Hype Creator 60fps", presets_dir=dirs["presets"])
            self.assertTrue(Path(saved["path"]).is_file())
            self.assertIn("director.py auto", saved["preset"]["cli_command"])

    def test_require_gpu_fails_cleanly_without_device(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            dirs = director.ensure_workspace_dirs(root)
            director.seed_demo_workspace(root)
            proj_dir = dirs["exports"] / "gpu_req_proj"
            director.build_timeline(
                dirs["raw"] / "demo_creator_take.mp4",
                prompt="Test GPU require",
                project_dir=proj_dir,
                style_path=root / "STYLE.md",
                manifest_path=root / "assets_manifest.json",
            )
            with mock.patch.object(director, "probe_gpu_encoders", return_value={
                "compiled_codecs": ["h264_nvenc"],
                "available_gpu": [],
                "preferred": None,
                "preferred_codec": "libx264",
                "mode": "cpu",
                "gpu_name": None,
            }):
                with self.assertRaises(RuntimeError) as ctx:
                    director.render_export(proj_dir / "timeline.json", gpu_policy="require_gpu")
            self.assertIn("GPU encoding required", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
