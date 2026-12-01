import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / 'scripts/engine.py'
spec = importlib.util.spec_from_file_location('onda_engine', source)
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)


class AudioExportTests(unittest.TestCase):
    def test_wav_preserves_rate_and_channels_and_encodes_pcm24(self):
        """Protect the audio promise: no upsampling, filtering or extra lossy encoding."""
        imageio = types.SimpleNamespace(get_ffmpeg_exe=lambda: '/local/ffmpeg')
        with patch.dict(sys.modules, {'imageio_ffmpeg': imageio}), patch.object(engine.subprocess, 'run') as run:
            engine.decode(Path('/a song/original.opus'), Path('/project/Mix.wav'))
        args = run.call_args.args[0]
        self.assertIn('pcm_s24le', args)
        self.assertNotIn('-ar', args)
        self.assertNotIn('-ac', args)
        self.assertNotIn('-af', args)
        self.assertIn('/a song/original.opus', args)
        self.assertTrue(run.call_args.kwargs['check'])

    def test_youtube_has_a_javascript_runtime_and_no_playlists(self):
        options = engine.ydl_options()
        self.assertTrue(options['noplaylist'])
        self.assertIn('node', options['js_runtimes'])
        self.assertNotIn('cookiesfrombrowser', options)


if __name__ == '__main__':
    unittest.main()
