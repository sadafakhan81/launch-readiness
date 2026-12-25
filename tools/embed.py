"""Free embeddings with all-MiniLM-L6-v2 (Apache 2.0). Reads a JSON list of texts on stdin, writes a JSON list of vectors.
Setup, once: python -m pip install onnxruntime tokenizers numpy
The first run downloads the model (about 80 MB) into data/model."""
import hashlib, io, json, pathlib, sys, tarfile, urllib.request

import numpy as np
import onnxruntime
from tokenizers import Tokenizer

URL = "https://chroma-onnx-models.s3.amazonaws.com/all-MiniLM-L6-v2/onnx.tar.gz"
SHA256 = "913d7300ceae3b2dbc2c50d1de4baacab4be7b9380491c27fab7418616a16ec3"
FOLDER = pathlib.Path(__file__).resolve().parent.parent / "data" / "model"
FILES = ("model.onnx", "tokenizer.json")

if not all((FOLDER / f).exists() for f in FILES):
    print("Downloading the free model, once...", file=sys.stderr)
    archive = urllib.request.urlopen(URL, timeout=300).read()
    if hashlib.sha256(archive).hexdigest() != SHA256:
        sys.exit("The downloaded model is not the expected file, so it was not used.")
    FOLDER.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        for f in FILES:
            (FOLDER / f).write_bytes(tar.extractfile(f"onnx/{f}").read())

tokenizer = Tokenizer.from_file(str(FOLDER / "tokenizer.json"))
tokenizer.no_padding()
tokenizer.enable_truncation(256)
session = onnxruntime.InferenceSession(str(FOLDER / "model.onnx"), providers=["CPUExecutionProvider"])


def embed(text):
    t = tokenizer.encode(text)
    row = lambda x: np.array([x], dtype=np.int64)
    words = session.run(None, {"input_ids": row(t.ids), "attention_mask": row(t.attention_mask), "token_type_ids": row(t.type_ids)})[0][0]
    v = words.mean(axis=0)
    return [round(float(x), 5) for x in v / np.linalg.norm(v)]


if __name__ == "__main__":
    json.dump([embed(t) for t in json.loads(sys.stdin.buffer.read())], sys.stdout)
