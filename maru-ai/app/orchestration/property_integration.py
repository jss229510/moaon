"""Explicit registration boundary for a future first-stage property agent.

The transport and authentication are deliberately supplied by the integration
owner after the agent contract is agreed; this module performs no I/O itself.
"""
import inspect
from typing import Awaitable, Callable

from pydantic import ValidationError

from .agents import Adapter, AgentRegistry
from .errors import CoordinationError
from .models import Agent, AgentCall, AgentReply, Recommendation


class PropertyRegistry(AgentRegistry):
    def __init__(self, *args, region_validator=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.region_validator = region_validator

    def version(self, agent):
        version = super().version(agent)
        return f"{version}:region-guard-v1" if agent == Agent.PROPERTY and agent in self.adapters else version

    async def execute(self, call: AgentCall) -> AgentReply:
        reply = await super().execute(call)
        if call.agent != Agent.PROPERTY or reply.status != "ok":
            return reply
        self.validate_cached_property(call.conditions.region, reply.data)
        return reply

    def validate_cached_property(self, requested_region, data):
        """Recheck untrusted results, including previously persisted results."""
        if Agent.PROPERTY not in self.adapters:
            raise CoordinationError("AGENT_UNAVAILABLE", 503)
        try:
            candidates = Recommendation.model_validate(data).model_dump(mode="json")["candidates"]
        except (ValidationError, TypeError, ValueError):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502) from None
        if not candidates:
            return
        ids = [home["id"] for candidate in candidates for home in candidate["properties"]]
        if len(ids) != len(set(ids)):
            raise CoordinationError("AGENT_RESOURCE_MISMATCH", 502)
        if any(home["region"] is None for candidate in candidates for home in candidate["properties"]):
            raise CoordinationError("AGENT_SCHEMA_INVALID", 502)
        if self.region_validator is None or not requested_region:
            raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502)
        for candidate in candidates:
            regions = [candidate["region"], *(home["region"] for home in candidate["properties"])]
            for region in regions:
                try:
                    valid = self.region_validator(requested_region, region)
                except Exception:
                    raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502) from None
                if type(valid) is not bool:
                    raise CoordinationError("PROPERTY_REGION_UNVERIFIED", 502)
                if not valid:
                    raise CoordinationError("AGENT_RESOURCE_MISMATCH", 502)


def property_registry(
    client: Callable[[AgentCall], Awaitable[AgentReply | dict]] | None = None,
    *, version: str | None = None, testing: bool = False, retry_safe: bool = False,
    region_validator: Callable[[str, str], bool] | None = None,
) -> AgentRegistry:
    """Create a property-only registry; absent configuration fails closed.

    retry_safe is opt-in only after the adapter's idempotency is established.
    AgentRegistry remains responsible for deadlines and response validation.
    """
    if client is None:
        if version is not None or retry_safe or region_validator is not None:
            raise ValueError("Property adapter options require an explicit client")
        return AgentRegistry(testing=testing)
    if not callable(client) or not (inspect.iscoroutinefunction(client) or inspect.iscoroutinefunction(getattr(client, "__call__", None))):
        raise ValueError("Property adapter client must be async")
    if not isinstance(version, str) or not version.strip() or len(version) > 128:
        raise ValueError("An explicit property adapter version is required")
    if region_validator is not None and (not callable(region_validator) or inspect.iscoroutinefunction(region_validator)
                                         or inspect.iscoroutinefunction(getattr(region_validator, "__call__", None))):
        raise ValueError("Region validator must be a synchronous callable")
    return PropertyRegistry({Agent.PROPERTY: Adapter(client, test_only=testing, retry_safe=retry_safe, version=version.strip())},
                            testing=testing, region_validator=region_validator)
