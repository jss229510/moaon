"""검증 시와 동일하게 로컬 Qwen3-8B와 선택한 LoRA 어댑터를 한 번만 로드한다."""
import os
import re
from pathlib import Path


def load_predictor():
    # 학원 로그인 환경의 할당을 덮어쓰거나 비어 있는 GPU를 임의로 선택하지 않는다.
    if not re.fullmatch(r"MIG-[0-9a-fA-F-]+", os.environ.get("CUDA_VISIBLE_DEVICES", "")):
        raise RuntimeError("Missing academy MIG assignment")
    base = Path(os.environ["MOAON_LEASE_MODEL_DIR"]).resolve(strict=True)
    adapter = Path(os.environ["MOAON_LEASE_ADAPTER_DIR"]).resolve(strict=True)
    if not (base / "model.safetensors.index.json").is_file() or not (adapter / "adapter_model.safetensors").is_file():
        raise RuntimeError("Missing local model or adapter")

    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    if torch.cuda.device_count() != 1 or not torch.cuda.is_bf16_supported():
        raise RuntimeError("One assigned BF16 device is required")
    if torch.cuda.mem_get_info()[0] < 8 * 2**30:
        raise RuntimeError("Insufficient free GPU memory")
    tokenizer = AutoTokenizer.from_pretrained(base, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(
        base, local_files_only=True, trust_remote_code=False, use_safetensors=True,
        dtype=torch.bfloat16, attn_implementation="sdpa", device_map={"": 0},
        quantization_config=BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True, bnb_4bit_compute_dtype=torch.bfloat16,
        ),
    )
    if not getattr(model, "is_loaded_in_4bit", False):
        raise RuntimeError("Expected a 4-bit base model")
    model = PeftModel.from_pretrained(model, str(adapter), is_trainable=False, local_files_only=True).eval()

    @torch.inference_mode()
    def predict(messages):
        ids = tokenizer.apply_chat_template(
            messages, tokenize=True, add_generation_prompt=True, enable_thinking=False,
        )
        if len(ids) > 4096:
            raise OverflowError("PROMPT_TOO_LONG")
        inputs = torch.tensor([ids], device="cuda")
        result = model.generate(
            input_ids=inputs, attention_mask=torch.ones_like(inputs), max_new_tokens=256,
            do_sample=False, temperature=None, top_k=None, top_p=None,
            pad_token_id=tokenizer.eos_token_id,
        )
        return tokenizer.decode(result[0, len(ids):], skip_special_tokens=True).strip()

    return predict
