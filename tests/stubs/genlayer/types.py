class Address(str):
    def __new__(cls, value: str = "0x0"):
        return super().__new__(cls, value)

    @property
    def as_hex(self) -> str:
        return str(self)


class u256(int):
    pass


class i32(int):
    pass


__all__ = ["Address", "u256", "i32"]
